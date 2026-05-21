// - v3 loader download — returns a one-liner loadstring file for a script - \\

import { NextRequest, NextResponse } from 'next/server'
import * as jose                     from 'jose'
import * as rate_limit               from '@core/security/rateLimit'
import * as middleware               from '@core/security/requestGuard'
import * as models                   from '@/models'
import { __rl_api_public }          from '@/lib/constants'
import { env, req_secret }          from '@/lib/env'
import * as projects                 from '@core/database/dal/projects'

/**
 * @description verify dashboard JWT cookie and return owner_id or null
 * @param {NextRequest} req
 * @returns {Promise<string | null>}
 */
async function _verify_session(req: NextRequest): Promise<string | null> {

  const token = req.cookies.get('__atmc__sess__')?.value
  if (!token) return null

  try {
    const secret      = new TextEncoder().encode(req_secret('JWT_SECRET', 'dev-secret-change-me'))
    const { payload } = await jose.jwtVerify(token, secret, { algorithms: ['HS256'] })
    return payload.sub as string
  } catch {
    return null
  }

}

/**
 * @description GET /api/v3/projects/:project_uuid/scripts/:script_uuid/loader
 *   returns a one-liner .lua file: loadstring(game:HttpGet("..."))()
 *   the URL points to the actual loader served at /scripts/v4/loaders/:script_id.lua
 *
 *   optional query params:
 *     key — 32-char user key to append as ?key= on the loader URL (personalized embed)
 *
 * @param {NextRequest}                                    req
 * @param {{ project_uuid: string; script_uuid: string }} params
 * @returns {NextResponse} 200 .lua one-liner attachment | 401 | 404 | 429 | 500
 */
export async function handle_download_loader(
  req   : NextRequest,
  params: { project_uuid: string; script_uuid: string },
): Promise<NextResponse> {

  const ip   = middleware.get_client_ip(req)
  const rl   = rate_limit.check_rate_limit(`loader_dl:${ip}`, __rl_api_public.window_ms, __rl_api_public.max)
  const hdrs = rate_limit.rate_limit_headers(__rl_api_public.max, rl.remaining, rl.reset_ms)

  if (!rl.allowed) {
    return NextResponse.json(models.err_response('Rate limit exceeded', 'RATE_LIMIT'), { status: 429, headers: hdrs })
  }

  const owner_id = await _verify_session(req)
  if (!owner_id) {
    return NextResponse.json(models.err_response('Unauthorized', 'UNAUTHORIZED'), { status: 401, headers: hdrs })
  }

  const { project_uuid, script_uuid } = params

  // - verify project + script ownership - \\
  let project: Awaited<ReturnType<typeof projects.project_by_id>>
  try {
    project = await projects.project_by_id(project_uuid, owner_id)
  } catch {
    return NextResponse.json(models.err_response('Internal server error', 'INTERNAL'), { status: 500, headers: hdrs })
  }

  if (!project) {
    return NextResponse.json(models.err_response('Project not found', 'NOT_FOUND'), { status: 404, headers: hdrs })
  }

  const script_row = project.scripts.find(s => s.id === script_uuid)
  if (!script_row) {
    return NextResponse.json(models.err_response('Script not found', 'NOT_FOUND'), { status: 404, headers: hdrs })
  }

  // - build loader URL: {app_url}/scripts/v4/loaders/{script_id}.lua - \\
  const user_key   = req.nextUrl.searchParams.get('key') ?? undefined
  const key_suffix = user_key ? '?key=' + user_key : ''
  const loader_url = env.app_url + '/scripts/v4/loaders/' + script_row.id + '.lua' + key_suffix

  // - one-liner: loadstring only - \\
  const one_liner = `loadstring(game:HttpGet("${loader_url}"))()\n`

  const filename  = script_row.id + '.lua'

  return new NextResponse(one_liner, {
    status : 200,
    headers: {
      ...hdrs,
      'Content-Type'       : 'text/plain; charset=utf-8',
      'Content-Disposition': `attachment; filename="${filename}"`,
      'Cache-Control'      : 'no-store',
    },
  })

}
