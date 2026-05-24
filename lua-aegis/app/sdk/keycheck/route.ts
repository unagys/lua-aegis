// - /sdk/keycheck — public lightweight pre-flight on sdk.luaegis.net. CORS open, JSON-in, JSON-out.   - \\
// - intentionally less locked-down than /api/v3/keys/check (no signed-request handshake): this is for  - \\
// - showing "your key looks ok" before the real loader hands the player a session. the loader stays    - \\
// - the actual security boundary. read-only — never mutates HWID, never increments anything.            - \\

import { NextRequest, NextResponse }   from 'next/server'
import * as rate_limit                 from '@core/security/rateLimit'
import * as middleware                 from '@core/security/requestGuard'
import * as models                     from '@/models'
import { user_by_key }                 from '@core/database/dal/users'
import { __rl_api_public }             from '@/lib/constants'

const __cors: Record<string, string> = {
  'Access-Control-Allow-Origin' : '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
  'Access-Control-Max-Age'      : '86400',
}

// - preflight - \\
export async function OPTIONS(): Promise<NextResponse> {
  return new NextResponse(null, { status: 204, headers: __cors })
}

type check_reason = 'not_found' | 'expired' | 'banned' | 'bad_request'

interface check_body {
  project ?: string         // - project uuid - \\
  key     ?: string         // - the buyer's API key - \\
  hwid    ?: string         // - reserved for future use; ignored today (loader is the HWID gate) - \\
}

/**
 * @description POST /sdk/keycheck — { project, key, hwid? } → { valid, reason? }. always 200 with
 *   `success: true`; the `data.valid` boolean is what callers branch on. uniform "not_found" reason
 *   for shape failures so a bad request doesn't enumerate valid project ids.
 * @param {NextRequest} req
 * @returns {NextResponse}
 */
export async function POST(req: NextRequest): Promise<NextResponse> {

  // - rate limit per IP. shares the public-API bucket so abuse on /sdk doesn't bleed a key's quota. - \\
  const ip   = middleware.get_client_ip(req)
  const rl   = rate_limit.check_rate_limit(`sdk:keycheck:${ip}`, __rl_api_public.window_ms, __rl_api_public.max)
  const hdrs = { ...__cors, ...rate_limit.rate_limit_headers(__rl_api_public.max, rl.remaining, rl.reset_ms) }
  if (!rl.allowed) {
    return NextResponse.json(models.err_response('Rate limit exceeded', 'RATE_LIMIT'), { status: 429, headers: hdrs })
  }

  let body: check_body
  try {
    body = await req.json() as check_body
  } catch {
    return NextResponse.json(models.ok_response({ valid: false, reason: 'bad_request' satisfies check_reason }), { status: 200, headers: hdrs })
  }

  const project = (body.project ?? '').trim()
  const key     = (body.key     ?? '').trim()

  // - shape gate: project must look like a UUID, key must look credible. uniform "not_found" so a    - \\
  // - request with a bad project shape is indistinguishable from a real key that doesn't exist.       - \\
  if (!/^[0-9a-f-]{36}$/i.test(project) || key.length < 8) {
    return NextResponse.json(models.ok_response({ valid: false, reason: 'not_found' satisfies check_reason }), { status: 200, headers: hdrs })
  }

  const user = await user_by_key(project, key).catch(() => null)
  if (!user) {
    return NextResponse.json(models.ok_response({ valid: false, reason: 'not_found' satisfies check_reason }), { status: 200, headers: hdrs })
  }

  const now = Math.floor(Date.now() / 1000)

  if (user.status === 'banned' || (user.ban_until != null && user.ban_until > now)) {
    return NextResponse.json(models.ok_response({ valid: false, reason: 'banned' satisfies check_reason }), { status: 200, headers: hdrs })
  }

  if (user.key_expire != null && user.key_expire > 0 && user.key_expire < now) {
    return NextResponse.json(models.ok_response({ valid: false, reason: 'expired' satisfies check_reason }), { status: 200, headers: hdrs })
  }

  return NextResponse.json(models.ok_response({ valid: true }), { status: 200, headers: hdrs })

}
