import { NextRequest, NextResponse }              from 'next/server'
import * as rate_limit                            from '@core/security/rateLimit'
import * as middleware                            from '@core/security/requestGuard'
import * as models                                from '@/models'
import { __rl_api_public }                       from '@/lib/constants'
import * as projects                              from '@core/database/dal/projects'
import { sessions_active_counts_by_project_ids } from '@core/database/dal/sessions'
import { users_count_by_status_in_projects,
         users_count_for_project }               from '@core/database/dal/users'
import { activity_exec_counts_by_scripts,
         activity_exec_count_24h_by_project }     from '@core/database/dal/activity'
import { make_endpoint_cache }                    from '@core/cache/_simple_endpoint_cache'
import { require_project_permission }             from '@core/security/workspace_access'
import { workspace_error_response }               from '@/controller/v3/workspaces/v3.workspace_helpers'

// - short TTL (15s) · active_sessions changes second-to-second when players join/leave. 15s cap on   - \\
// - staleness still gives a 10× DB load reduction on dashboards polling every 1-2s.                    - \\
const __project_stats_cache = make_endpoint_cache('projects:project_stats', 15)

/**
 * @description GET /api/v3/projects/:project_uuid/stats
 *   returns project-level rollups for the project detail modal: live active session count, all-time
 *   execution total (sum of per-script counters), last-24h executions, banned-user count, total user
 *   count, and total script count. owner-scoped; mirrors the script-level stats endpoint.
 * @param {NextRequest} req
 * @param {{ project_uuid: string }} params
 * @returns {NextResponse} 200 { active_sessions, total_executions, executions_24h, blacklisted_users, total_users, total_scripts } | 401 | 404 | 429
 */
export async function handle_project_stats(
  req   : NextRequest,
  params: { project_uuid: string },
): Promise<NextResponse> {

  const ip   = middleware.get_client_ip(req)
  const rl   = rate_limit.check_rate_limit(`project_stats:${ip}`, __rl_api_public.window_ms, __rl_api_public.max)
  const hdrs = rate_limit.rate_limit_headers(__rl_api_public.max, rl.remaining, rl.reset_ms)

  if (!rl.allowed) {
    return NextResponse.json(models.err_response('Rate limit exceeded', 'RATE_LIMIT'), { status: 429, headers: hdrs })
  }

  const { project_uuid } = params
  let access
  try {
    access = await require_project_permission(req, project_uuid, 'analytics_view')
  } catch (error) {
    return workspace_error_response(error, hdrs)
  }
  const owner_id = access.context.owner_id
  const __cache_id = `${owner_id}:${project_uuid}`

  // !!! cache lookup · key includes owner_id to enforce per-owner scoping !!! \\
  const __cached = await __project_stats_cache.get(__cache_id)
  if (__cached) {
    return NextResponse.json(
      models.ok_response(__cached as Record<string, unknown>),
      { status: 200, headers: hdrs },
    )
  }

  // - verify ownership - \\
  const project = access.project

  // - all-time executes + script count come from the already-loaded project (no extra query) - \\
  const __scripts          = project.scripts ?? []
  const total_scripts      = __scripts.length
  const __script_counts    = await activity_exec_counts_by_scripts(__scripts.map(script => script.id))
  const total_executions   = Array.from(__script_counts.values()).reduce((sum, count) => sum + count, 0)

  // - live counts in parallel; each fails soft to 0 so one outage doesn't blank the whole modal - \\
  const [__sessions, __user_counts, total_users, executions_24h] = await Promise.all([
    sessions_active_counts_by_project_ids([project_uuid]).catch(() => new Map<string, number>()),
    users_count_by_status_in_projects([project_uuid]).catch(() => ({ active: 0, banned: 0, active_yesterday: 0, banned_yesterday: 0 })),
    users_count_for_project(project_uuid).catch(() => 0),
    activity_exec_count_24h_by_project(project_uuid).catch(() => 0),
  ])

  const __payload = {
    active_sessions  : __sessions.get(project_uuid) ?? 0,
    total_executions,
    executions_24h,
    blacklisted_users: __user_counts.banned,
    total_users,
    total_scripts,
  }

  await __project_stats_cache.seed(__cache_id, __payload)

  return NextResponse.json(
    models.ok_response(__payload),
    { status: 200, headers: hdrs },
  )

}
