import { NextRequest, NextResponse }  from 'next/server'
import * as jose                      from 'jose'
import * as rate_limit                from '@core/security/rateLimit'
import * as middleware                from '@core/security/requestGuard'
import * as models                    from '@/models'
import { __rl_api_public }           from '@/lib/constants'
import * as env                       from '@/lib/env'
import * as projects                  from '@core/database/dal/projects'
import { make_endpoint_cache }        from '@core/cache/_simple_endpoint_cache'
import type { project_script_item }  from '@/models'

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

  // - verify session - \\
  const token = req.cookies.get('__atmc__sess__')?.value
  if (!token) {
    return NextResponse.json(models.err_response('Unauthorized', 'UNAUTHORIZED'), { status: 401, headers: hdrs })
  }

  let owner_id: string
  try {
    const secret      = new TextEncoder().encode(env.req_secret('JWT_SECRET', 'dev-secret-change-me'))
    const { payload } = await jose.jwtVerify(token, secret, { algorithms: ['HS256'] })
    owner_id          = payload.sub as string
  } catch {
    return NextResponse.json(models.err_response('Invalid session', 'UNAUTHORIZED'), { status: 401, headers: hdrs })
  }

  const { project_uuid } = params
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
  let project: Awaited<ReturnType<typeof projects.project_by_id>>
  try {
    project = await projects.project_by_id(project_uuid, owner_id)
  } catch {
    return NextResponse.json(models.err_response('Internal server error', 'INTERNAL'), { status: 500, headers: hdrs })
  }

  if (!project) {
    return NextResponse.json(models.err_response('Project not found', 'NOT_FOUND'), { status: 404, headers: hdrs })
  }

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
