import { NextRequest, NextResponse }  from 'next/server'
import * as rate_limit                from '@core/security/rateLimit'
import * as middleware                from '@core/security/requestGuard'
import * as models                    from '@/models'
import { __rl_api_public }           from '@/lib/constants'
import * as projects                  from '@core/database/dal/projects'
import { make_endpoint_cache }        from '@core/cache/_simple_endpoint_cache'
import type { project_script_item }  from '@/models'
import { require_project_permission } from '@core/security/workspace_access'
import { workspace_error_response }   from '@/controller/v3/workspaces/v3.workspace_helpers'

// - cache scripts list by composite (owner_id, project_id) so a leaked session can't read across     - \\
// - owners. 60s TTL · scripts list changes slowly (create/delete/version bump are owner-initiated).   - \\
const __scripts_cache = make_endpoint_cache('projects:scripts', 60)

/**
 * @description GET /api/v3/projects/:project_uuid/scripts — list scripts for a project owned by the authed user
 * @param {NextRequest} req
 * @param {{ project_uuid: string }} params
 * @returns {NextResponse} 200 { scripts: project_script_item[] } | 401 | 403 | 404 | 429 | 500
 */
export async function handle_projects_scripts(req: NextRequest, params: { project_uuid: string }): Promise<NextResponse> {

  const ip   = middleware.get_client_ip(req)
  const rl   = rate_limit.check_rate_limit(`project_scripts:${ip}`, __rl_api_public.window_ms, __rl_api_public.max)
  const hdrs = rate_limit.rate_limit_headers(__rl_api_public.max, rl.remaining, rl.reset_ms)

  if (!rl.allowed) {
    return NextResponse.json(models.err_response('Rate limit exceeded', 'RATE_LIMIT'), { status: 429, headers: hdrs })
  }

  const { project_uuid } = params
  let access
  try {
    access = await require_project_permission(req, project_uuid, 'scripts_view')
  } catch (error) {
    return workspace_error_response(error, hdrs)
  }
  const owner_id  = access.context.owner_id
  const __cache_id = `${owner_id}:${project_uuid}`

  // !!! cache lookup !!! \\
  const __cached = await __scripts_cache.get(__cache_id)
  if (__cached) {
    return NextResponse.json(
      models.ok_response({ scripts: __cached as project_script_item[] }),
      { headers: hdrs },
    )
  }

  // - fetch project — ownership enforced at query level (must match owner_id) - \\
  const project = access.project

  const scripts = (project.scripts ?? []).map<project_script_item>(s => ({
    id             : s.id,
    project_id     : s.project_id,
    name           : s.name,
    status         : s.status,
    version        : s.version,
    uuid           : s.id,
    updated_at     : new Date(s.updated_at).toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }),
    created_at     : new Date(s.created_at).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }),
    ffa_mode       : s.ffa_mode,
    dev_consoles   : s.dev_consoles,
    heartbeat      : s.heartbeat,
    fast_mode      : s.fast_mode,
    auto_sec_update: s.auto_sec_update,
    project_uuid_raw: project.id,
  }))

  await __scripts_cache.seed(__cache_id, scripts)

  return NextResponse.json(
    models.ok_response({ scripts }),
    { headers: hdrs },
  )

}
