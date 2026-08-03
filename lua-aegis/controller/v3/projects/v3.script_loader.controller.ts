// - v3 loader download — returns a one-liner loadstring file for a script - \\

import { NextRequest, NextResponse } from 'next/server'
import * as rate_limit               from '@core/security/rateLimit'
import * as middleware               from '@core/security/requestGuard'
import * as models                   from '@/models'
import { __rl_api_public }          from '@/lib/constants'
import { env }                       from '@/lib/env'
import { require_project_permission } from '@core/security/workspace_access'
import { workspace_error_response }   from '@/controller/v3/workspaces/v3.workspace_helpers'
import { build_loader_download_source,
         is_loader_download_key }       from '@core/loader/loader_download'

/**
 * @description GET /api/v3/projects/:project_uuid/scripts/:script_uuid/loader
 *   returns a one-liner .lua file: loadstring(game:HttpGet("..."))()
 *   the URL points to the actual loader served at /scripts/v4/loaders/:script_id.lua
 * @param {NextRequest}                                    req
 * @param {{ project_uuid: string; script_uuid: string }} params
 * @returns {NextResponse} 200 .lua one-liner attachment | 401 | 404 | 429 | 500
 */
export async function handle_download_loader(
  req   : NextRequest,
  params: { project_uuid: string; script_uuid: string },
): Promise<NextResponse> {

  if (req.nextUrl.searchParams.has('key')) {
    return NextResponse.json(models.err_response('Personalized loader keys require POST', 'KEY_IN_URL'), { status: 400 })
  }

  return __handle_download_loader(req, params)

}

/**
 * @description POST /api/v3/projects/:project_uuid/scripts/:script_uuid/loader
 *   returns a personalized loader while keeping the key out of request URLs.
 * @param {NextRequest}                                    req
 * @param {{ project_uuid: string; script_uuid: string }} params
 * @returns {NextResponse} 200 .lua one-liner attachment | 400 | 401 | 404 | 429 | 500
 */
export async function handle_download_loader_personalized(
  req   : NextRequest,
  params: { project_uuid: string; script_uuid: string },
): Promise<NextResponse> {

  let body: unknown
  try {
    const __body_text = await req.text()
    if (__body_text.length > 256) throw new Error('Request body is too large')
    body = JSON.parse(__body_text)
  } catch {
    return NextResponse.json(models.err_response('Invalid request body', 'INVALID_BODY'), { status: 400 })
  }

  if (
    typeof body !== 'object'
    || body === null
    || Array.isArray(body)
    || Object.keys(body).length !== 1
    || !('key' in body)
    || typeof body.key !== 'string'
  ) {
    return NextResponse.json(models.err_response('Invalid request body', 'INVALID_BODY'), { status: 400 })
  }

  if (!is_loader_download_key(body.key)) {
    return NextResponse.json(models.err_response('Invalid user key', 'INVALID_KEY'), { status: 400 })
  }

  return __handle_download_loader(req, params, body.key)

}

async function __handle_download_loader(
  req      : NextRequest,
  params   : { project_uuid: string; script_uuid: string },
  user_key?: string,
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
