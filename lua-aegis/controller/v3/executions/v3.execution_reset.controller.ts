import { NextRequest, NextResponse }             from 'next/server'
import * as models                               from '@/models'
import * as execution_resets                     from '@core/database/dal/execution_resets'
import { require_project_permission,
         require_workspace_permission,
         workspace_access_error }                from '@core/security/workspace_access'
import { workspace_error_response }              from '@/controller/v3/workspaces/v3.workspace_helpers'
import * as projects                              from '@core/database/dal/projects'
import { execution_metrics_cache_invalidate }    from '@core/cache/execution_metrics_cache'
import type { execution_reset_scope,
              workspace_context }                from '@/models'
import * as rate_limit                           from '@core/security/rateLimit'

const __reset_rate = { window_ms: 60_000, max: 10 }
// - a workspace-scope reset locks every script row of the owner (FOR UPDATE OF s), so it can - \\
// - serialize live executions. it is a rare admin action; cap it far tighter than scoped resets - \\
// - to remove the repeated-fire stall vector without affecting normal use.                       - \\
const __workspace_reset_rate = { window_ms: 300_000, max: 3 }

/**
 * @description POST /api/v3/executions/reset creates a non-destructive execution boundary.
 * @param {NextRequest} req
 * @returns {Promise<NextResponse>}
 */
export async function handle_execution_reset(req: NextRequest): Promise<NextResponse> {

  try {
    const body       = await req.json().catch(() => null) as Record<string, unknown> | null
    const scope_type = body?.scope_type
    const project_id = typeof body?.project_id === 'string' ? body.project_id : null
    const script_id  = typeof body?.script_id === 'string' ? body.script_id : null

    if (scope_type !== 'script' && scope_type !== 'project' && scope_type !== 'workspace') {
      return NextResponse.json(models.err_response('A valid reset scope is required', 'VALIDATION'), { status: 400 })
    }

    let context: workspace_context
    if (scope_type === 'workspace') {
      if (project_id || script_id) return NextResponse.json(models.err_response('Workspace reset does not accept project or script targets', 'VALIDATION'), { status: 400 })
      context = await require_workspace_permission(req, 'executions_clear')
      if (!context.is_owner && context.scope_type !== 'account') {
        throw new workspace_access_error(403, 'FORBIDDEN', 'Workspace reset requires account-wide scope')
      }
    } else {
      if (!project_id) return NextResponse.json(models.err_response('A project target is required', 'VALIDATION'), { status: 400 })
      const access = await require_project_permission(req, project_id, 'executions_clear')
      context = access.context

      if (scope_type === 'script') {
        if (!script_id || !access.project.scripts.some(script => script.id === script_id)) {
          return NextResponse.json(models.err_response('Script not found', 'NOT_FOUND'), { status: 404 })
        }
      } else if (script_id) {
        return NextResponse.json(models.err_response('Project reset does not accept a script target', 'VALIDATION'), { status: 400 })
      }
    }

    const reset_rate = rate_limit.check_rate_limit(`execution:reset:${context.owner_id}`, __reset_rate.window_ms, __reset_rate.max)
    if (!reset_rate.allowed) {
      return NextResponse.json(models.err_response('Rate limit exceeded', 'RATE_LIMIT'), { status: 429 })
    }
    if (scope_type === 'workspace') {
      const ws_reset_rate = rate_limit.check_rate_limit(`execution:reset:ws:${context.owner_id}`, __workspace_reset_rate.window_ms, __workspace_reset_rate.max)
      if (!ws_reset_rate.allowed) {
        return NextResponse.json(models.err_response('Rate limit exceeded', 'RATE_LIMIT'), { status: 429 })
      }
    }

    const owner_projects = await projects.projects_by_owner(context.owner_id)
    const affected_projects = owner_projects
      .filter(project => scope_type === 'workspace' || project.id === project_id)
      .map(project => ({
        id        : project.id,
        script_ids: (project.scripts ?? [])
          .filter(script => scope_type !== 'script' || script.id === script_id)
          .map(script => script.id),
      }))

    const result = await execution_resets.execution_reset_create({
      owner_id  : context.owner_id,
      actor_id  : context.actor_id,
      scope_type: scope_type as execution_reset_scope,
      project_id,
      script_id,
    })

    await execution_metrics_cache_invalidate(context.owner_id, affected_projects)

    return NextResponse.json(models.ok_response(result), { status: 201 })
  } catch (error) {
    return workspace_error_response(error)
  }

}
