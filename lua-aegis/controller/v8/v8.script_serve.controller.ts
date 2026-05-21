// - v8 script serve — returns ak1-encrypted script payload for valid whitelisted sessions - \\
// - called by the loader at step 3.5, after /start confirms the session - \\

import { NextRequest, NextResponse } from 'next/server'
import * as rate_limit               from '@core/security/rateLimit'
import * as middleware               from '@core/security/requestGuard'
import * as session_store            from '@core/security/session_store'
import * as ak1                      from '@core/crypto/ak1'
import * as projects_dal             from '@core/database/dal/projects'
import { get_script_file }           from '@core/storage/r2'
import { __rl_execute }              from '@/lib/constants'

/**
 * @description GET /api/v8/script/:session_id
 *   serves the encrypted script payload to a valid, started whitelist session.
 *   response body is an ak1-encoded string that decodes to JSON: {"src":"<lua source>"}
 *
 * @param {NextRequest}                  req
 * @param {{ session_id: string }} params
 * @returns {NextResponse} 200 plain text ak1 blob | 400 | 403 | 404 | 429 | 500
 */
export async function handle_script_serve(
  req   : NextRequest,
  params: { session_id: string },
): Promise<NextResponse> {

  const ip   = middleware.get_client_ip(req)
  const rl   = rate_limit.check_rate_limit(`script_serve:${ip}`, __rl_execute.window_ms, __rl_execute.max)
  const hdrs = rate_limit.rate_limit_headers(__rl_execute.max, rl.remaining, rl.reset_ms)

  if (!rl.allowed) {
    return new NextResponse('rate_limit', { status: 429, headers: hdrs })
  }

  const { session_id } = params

  if (!session_id || session_id.length < 8) {
    return new NextResponse('bad_session', { status: 400, headers: hdrs })
  }

  // - validate session - \\
  let session: Awaited<ReturnType<typeof session_store.session_get>>
  try {
    session = await session_store.session_get(session_id)
  } catch {
    return new NextResponse('internal', { status: 500, headers: hdrs })
  }

  if (!session || !session.started) {
    return new NextResponse('session_invalid', { status: 403, headers: hdrs })
  }

  const now_s = Math.floor(Date.now() / 1000)
  if (session.expires_at < now_s) {
    return new NextResponse('session_expired', { status: 403, headers: hdrs })
  }

  // - fetch script row to get file_path - \\
  let script_row: Awaited<ReturnType<typeof projects_dal.script_by_id>>
  try {
    script_row = await projects_dal.script_by_id(session.script_uuid)
  } catch {
    return new NextResponse('internal', { status: 500, headers: hdrs })
  }

  if (!script_row) {
    return new NextResponse('script_not_found', { status: 404, headers: hdrs })
  }

  if (script_row.status !== 'active') {
    return new NextResponse('script_inactive', { status: 403, headers: hdrs })
  }

  if (!script_row.file_path) {
    return new NextResponse('script_no_file', { status: 404, headers: hdrs })
  }

  // - SECURE: serve the wrapper-protected blob, NOT the raw source. attacker who passes auth and    - \\
  // - hits this endpoint directly (loader doesn't call it on the v9 path) only gets the wrapped     - \\
  // - and (when available) luraph-obfuscated payload — same as /api/v8/preload. raw file_path is    - \\
  // - retained as the AEGIS_DEV_NOWRAP escape hatch for debugging.                                   - \\
  const __dev_nowrap = process.env.AEGIS_DEV_NOWRAP === '1'
  const __blob_path  = __dev_nowrap
    ? script_row.file_path
    : (script_row.obfuscated_file_path ?? script_row.wrapped_file_path)

  if (!__blob_path) {
    return new NextResponse('script_not_wrapped', { status: 404, headers: hdrs })
  }

  let script_source: string
  try {
    script_source = await get_script_file(__blob_path)
  } catch {
    return new NextResponse('r2_error', { status: 500, headers: hdrs })
  }

  // - encrypt with user's session key — only this user can decrypt - \\
  const payload  = JSON.stringify({ src: script_source })
  const ak1_blob = ak1.ak1_encrypt(payload, session.key)

  return new NextResponse(ak1_blob, {
    status : 200,
    headers: {
      ...hdrs,
      'Content-Type': 'text/plain; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  })

}
