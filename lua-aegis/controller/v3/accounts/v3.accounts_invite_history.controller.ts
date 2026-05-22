import { NextRequest, NextResponse }   from 'next/server'
import * as jose                       from 'jose'
import * as rate_limit                 from '@core/security/rateLimit'
import * as middleware                 from '@core/security/requestGuard'
import * as models                     from '@/models'
import { __rl_api_public }            from '@/lib/constants'
import * as env                        from '@/lib/env'
import { account_by_id }              from '@core/database/dal/accounts'
import { make_endpoint_cache }        from '@core/cache/_simple_endpoint_cache'

// - cache invite_history JSONB column · append-only (new entries on redeem). 60s TTL caps lag      - \\
// - between a successful redeem and seeing the entry in history.                                     - \\
const __invite_history_cache = make_endpoint_cache('accounts:invite_history', 60)

/**
 * @description GET /api/v3/accounts/:account_uuid/invite-history — return invite redemption
 *   history stored on the account row (accounts.invite_history jsonb column).
 *   Only the account owner may access this.
 * @param {NextRequest} req
 * @param {{ account_uuid: string }} params
 * @returns {NextResponse} 200 { success, history } | 401 | 403 | 404 | 429
 */
export async function handle_accounts_invite_history(req: NextRequest, params: { account_uuid: string }): Promise<NextResponse> {

  const ip   = middleware.get_client_ip(req)
  const rl   = rate_limit.check_rate_limit(`invite_history:${ip}`, __rl_api_public.window_ms, __rl_api_public.max)
  const hdrs = rate_limit.rate_limit_headers(__rl_api_public.max, rl.remaining, rl.reset_ms)

  if (!rl.allowed) {
    return NextResponse.json(models.err_response('Rate limit exceeded', 'RATE_LIMIT'), { status: 429, headers: hdrs })
  }

  const token = req.cookies.get('__atmc__sess__')?.value
  if (!token) {
    return NextResponse.json(models.err_response('Unauthorized', 'UNAUTHORIZED'), { status: 401, headers: hdrs })
  }

  let session_sub: string
  try {
    const secret      = new TextEncoder().encode(env.req_secret('JWT_SECRET', 'dev-secret-change-me'))
    const { payload } = await jose.jwtVerify(token, secret, { algorithms: ['HS256'] })
    session_sub       = payload.sub as string
  } catch {
    return NextResponse.json(models.err_response('Invalid session', 'UNAUTHORIZED'), { status: 401, headers: hdrs })
  }

  const { account_uuid } = params

  if (session_sub !== account_uuid) {
    return NextResponse.json(models.err_response('Forbidden', 'FORBIDDEN'), { status: 403, headers: hdrs })
  }

  // !!! cache lookup · gated by owner-only authZ above !!! \\
  const __cached = await __invite_history_cache.get(account_uuid)
  if (__cached !== null) {
    return NextResponse.json(
      models.ok_response({ history: __cached as unknown[] }),
      { headers: hdrs },
    )
  }

  const account = await account_by_id(account_uuid)
  if (!account) {
    return NextResponse.json(models.err_response('Account not found', 'NOT_FOUND'), { status: 404, headers: hdrs })
  }

  const __history = account.invite_history ?? []
  await __invite_history_cache.seed(account_uuid, __history)

  return NextResponse.json(
    models.ok_response({ history: __history }),
    { headers: hdrs },
  )

}
