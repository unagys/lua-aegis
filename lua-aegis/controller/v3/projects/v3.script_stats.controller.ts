import { NextRequest, NextResponse }          from 'next/server'
import * as jose                              from 'jose'
import * as rate_limit                        from '@core/security/rateLimit'
import * as middleware                        from '@core/security/requestGuard'
import * as models                            from '@/models'
import { __rl_api_public }                   from '@/lib/constants'
import * as env                               from '@/lib/env'
import * as projects                          from '@core/database/dal/projects'
import { session_active_count_by_script }    from '@core/database/dal/sessions'
import { activity_exec_count_by_script,
         activity_exec_count_24h_by_script } from '@core/database/dal/activity'
import { make_endpoint_cache }                from '@core/cache/_simple_endpoint_cache'

// - short TTL (15s) · active_sessions changes second-to-second when players join/leave. 15s cap on   - \\
// - staleness still gives a 10× DB load reduction on dashboards polling every 1-2s.                    - \\
const __script_stats_cache = make_endpoint_cache('projects:script_stats', 15)

// - shared session verify - \\
async function verify_session(req: NextRequest): Promise<string | null> {

  const token = req.cookies.get('__atmc__sess__')?.value
  if (!token) return null

  try {
    const secret      = new TextEncoder().encode(env.req_secret('JWT_SECRET', 'dev-secret-change-me'))
    const { payload } = await jose.jwtVerify(token, secret, { algorithms: ['HS256'] })
    return payload.sub as string
  } catch {
    return null
  }

}

/**
 * @description GET /api/v3/projects/:project_uuid/scripts/:script_uuid/stats
 *   returns active session count, all-time execution count, last-24h execution count, and the
 *   earliest pending scheduled-restart timestamp (null when none) for a single script.
 * @param {NextRequest} req
 * @param {{ project_uuid: string; script_uuid: string }} params
 * @returns {NextResponse} 200 { active_sessions, total_executions, executions_24h, next_scheduled_restart_at } | 401 | 404 | 429
 */
export async function handle_script_stats(
  req   : NextRequest,
  params: { project_uuid: string; script_uuid: string },
): Promise<NextResponse> {

  const ip   = middleware.get_client_ip(req)
  const rl   = rate_limit.check_rate_limit(`script_stats:${ip}`, __rl_api_public.window_ms, __rl_api_public.max)
  const hdrs = rate_limit.rate_limit_headers(__rl_api_public.max, rl.remaining, rl.reset_ms)

  if (!rl.allowed) {
    return NextResponse.json(models.err_response('Rate limit exceeded', 'RATE_LIMIT'), { status: 429, headers: hdrs })
  }

  const owner_id = await verify_session(req)
  if (!owner_id) {
    return NextResponse.json(models.err_response('Unauthorized', 'UNAUTHORIZED'), { status: 401, headers: hdrs })
  }

  const { project_uuid, script_uuid } = params
  const __cache_id = `${owner_id}:${project_uuid}:${script_uuid}`

  // !!! cache lookup · key includes owner_id to enforce per-owner scoping !!! \\
  const __cached = await __script_stats_cache.get(__cache_id)
  if (__cached) {
    return NextResponse.json(
      models.ok_response(__cached as Record<string, unknown>),
      { status: 200, headers: hdrs },
    )
  }

  // - verify ownership - \\
  const project = await projects.project_by_id(project_uuid, owner_id).catch(() => null)
  if (!project) {
    return NextResponse.json(models.err_response('Project not found', 'NOT_FOUND'), { status: 404, headers: hdrs })
  }

  const script_belongs = project.scripts?.some((s: { id: string }) => s.id === script_uuid)
  if (!script_belongs) {
    return NextResponse.json(models.err_response('Script not found', 'NOT_FOUND'), { status: 404, headers: hdrs })
  }

  const [active_sessions, total_executions, executions_24h, __sched] = await Promise.all([
    session_active_count_by_script(script_uuid),
    activity_exec_count_by_script(script_uuid),
    activity_exec_count_24h_by_script(script_uuid),
    projects.script_get_scheduled_restart(script_uuid, project_uuid),
  ])

  const __payload = {
    active_sessions,
    total_executions,
    executions_24h,
    next_scheduled_restart_at: __sched?.at ?? null,
  }

  await __script_stats_cache.seed(__cache_id, __payload)

  return NextResponse.json(
    models.ok_response(__payload),
    { status: 200, headers: hdrs },
  )

}
