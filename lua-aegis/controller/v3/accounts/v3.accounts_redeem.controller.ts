import { NextRequest, NextResponse }  from 'next/server'
import * as jose                      from 'jose'
import * as rate_limit                from '@core/security/rateLimit'
import * as middleware                from '@core/security/requestGuard'
import * as models                    from '@/models'
import { __rl_api_public }           from '@/lib/constants'
import * as account_registry         from '@core/database/dal/account_registry'
import { invite_code_redeem }        from '@core/database/dal/invite_codes'
import { account_push_invite_history } from '@core/database/dal/accounts'
import * as cookies                   from '@core/security/cookies'
import * as env                       from '@/lib/env'
import type { account_plan }         from '@/models'

/**
 * @description POST /api/v3/accounts/:account_uuid/redeem — redeem an invite code
 *   to upgrade the current account's plan. Only the account owner may call this.
 * @param {NextRequest} req
 * @param {{ account_uuid: string }} params
 * @returns {NextResponse} 200 { success, plan } | 400 | 401 | 403 | 404 | 429
 */
export async function handle_accounts_redeem(req: NextRequest, params: { account_uuid: string }): Promise<NextResponse> {

  const ip   = middleware.get_client_ip(req)
  const rl   = rate_limit.check_rate_limit(`account_redeem:${ip}`, __rl_api_public.window_ms, __rl_api_public.max)
  const hdrs = rate_limit.rate_limit_headers(__rl_api_public.max, rl.remaining, rl.reset_ms)

  if (!rl.allowed) {
    return NextResponse.json(models.err_response('Rate limit exceeded', 'RATE_LIMIT'), { status: 429, headers: hdrs })
  }

  // - verify session - \\
  const token = req.cookies.get('__atmc__sess__')?.value
  if (!token) {
    return NextResponse.json(models.err_response('Unauthorized', 'UNAUTHORIZED'), { status: 401, headers: hdrs })
  }

  let session_sub    : string
  let session_payload: Record<string, unknown>
  try {
    const secret      = new TextEncoder().encode(env.req_secret('JWT_SECRET', 'dev-secret-change-me'))
    const { payload } = await jose.jwtVerify(token, secret, { algorithms: ['HS256'] })
    session_sub       = payload.sub as string
    session_payload   = payload as Record<string, unknown>
  } catch {
    return NextResponse.json(models.err_response('Invalid session', 'UNAUTHORIZED'), { status: 401, headers: hdrs })
  }

  const { account_uuid } = params

  // - only the account owner may redeem codes for their own account - \\
  if (session_sub !== account_uuid) {
    return NextResponse.json(models.err_response('Forbidden', 'FORBIDDEN'), { status: 403, headers: hdrs })
  }

  // - parse body - \\
  let invite_code: string
  try {
    const body  = await req.json() as { invite_code?: unknown }
    invite_code = typeof body.invite_code === 'string' ? body.invite_code.trim() : ''
  } catch {
    return NextResponse.json(models.err_response('Invalid request body', 'BAD_REQUEST'), { status: 400, headers: hdrs })
  }

  if (!invite_code) {
    return NextResponse.json(models.err_response('invite_code is required', 'BAD_REQUEST'), { status: 400, headers: hdrs })
  }

  // - verify account exists - \\
  const account = await account_registry.registry_by_uuid(account_uuid)
  if (!account) {
    return NextResponse.json(models.err_response('Account not found', 'NOT_FOUND'), { status: 404, headers: hdrs })
  }

  // - consume the invite code atomically, returns plan or null if invalid/already used - \\
  const result = await invite_code_redeem(invite_code, account_uuid)
  if (!result) {
    return NextResponse.json(models.err_response('Invalid or expired invite code', 'INVALID_INVITE'), { status: 400, headers: hdrs })
  }

  await account_registry.registry_update_plan(account_uuid, result.plan, result.expiry_date_unix)

  // - persist redeem entry to account's invite_history - \\
  await account_push_invite_history(account_uuid, {
    invite_code: invite_code.trim().toUpperCase(),
    plan       : result.plan,
    invited_by : result.created_by,
    redeemed_at: Math.floor(Date.now() / 1000),
  }).catch(() => {})

  const res = NextResponse.json(
    models.ok_response({ plan: result.plan, invited_by: result.created_by }),
    { headers: hdrs },
  )

  // - re-issue the session with the renewed plan + expiry so the read-only gate (middleware reads  - \\
  // - exp_unix from the JWT) lifts immediately, without a re-login. strip reserved JWT claims        - \\
  // - (iat/exp/token_type) before re-minting; mint helpers re-stamp them.                            - \\
  try {
    const { iat: _iat, exp: _exp, token_type: _tt, ...claims } = session_payload
    const new_payload = { ...claims, role: result.plan, exp_unix: result.expiry_date_unix }
    const [access_token, refresh_token] = await Promise.all([
      cookies.mint_access_token(new_payload),
      cookies.mint_refresh_token({ ...new_payload, token_type: 'refresh' }),
    ])
    cookies.set_session_cookies(res, access_token, refresh_token)
  } catch { /* non-fatal — plan is updated; session refreshes on next login at worst - \\ */ }

  return res

}
