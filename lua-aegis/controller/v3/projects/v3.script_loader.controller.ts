// - v3 loader download — returns a one-liner loadstring file for a script - \\

import { NextRequest, NextResponse } from 'next/server'
import * as rate_limit               from '@core/security/rateLimit'
import * as middleware               from '@core/security/requestGuard'
import * as models                   from '@/models'
import { __rl_api_public }          from '@/lib/constants'
import { env }                       from '@/lib/env'
import { require_project_permission } from '@core/security/workspace_access'
import { workspace_error_response }   from '@/controller/v3/workspaces/v3.workspace_helpers'
import { build_loader_download_source } from '@core/loader/loader_download'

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

  const { project_uuid, script_uuid } = params

  let access
  try {
    access = await require_project_permission(req, project_uuid, 'scripts_view')
  } catch (error) {
    return workspace_error_response(error, hdrs)
  }
  const project = access.project

  const script_row = project.scripts.find(s => s.id === script_uuid)
  if (!script_row) {
    return NextResponse.json(models.err_response('Script not found', 'NOT_FOUND'), { status: 404, headers: hdrs })
  }

  // - build the entry point against the canonical loader origin - \\
  const user_key = req.nextUrl.searchParams.get('key') ?? undefined
  let one_liner: string
  try {
    one_liner = build_loader_download_source(env.loader_url, script_row.id, user_key)
  } catch {
    return NextResponse.json(models.err_response('Invalid user key', 'INVALID_KEY'), { status: 400, headers: hdrs })
  }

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
