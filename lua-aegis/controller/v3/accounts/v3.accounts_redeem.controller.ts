import { NextRequest, NextResponse }  from 'next/server'
import * as jose                      from 'jose'
import * as rate_limit                from '@core/security/rateLimit'
import * as middleware                from '@core/security/requestGuard'
import * as models                    from '@/models'
import { __rl_api_public }           from '@/lib/constants'
import * as account_registry         from '@core/database/dal/account_registry'
import { invite_code_peek,
         invite_code_redeem }        from '@core/database/dal/invite_codes'
import { account_push_invite_history } from '@core/database/dal/accounts'
import * as cookies                   from '@core/security/cookies'
import * as env                       from '@/lib/env'
import { plan_rank, plan_value }     from '@/lib/plan_limits'
import type { account_plan }         from '@/models'

// - extend membership only opens 3 days before the current expiry. paid users that try to redeem    - \\
// - earlier are nudged to come back later; free / expired accounts bypass the gate (recovery path). - \\
const __EXTEND_WINDOW_DAYS = 3
const __SECONDS_PER_DAY    = 86_400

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

  // - parse body. confirm_downgrade is the two-phase gate: first POST without it surfaces a preview - \\
  // - when the redeem would lower the user's tier; client re-POSTs with it set to actually consume. - \\
  let invite_code     : string
  let confirm_downgrade: boolean
  try {
    const body = await req.json() as { invite_code?: unknown; confirm_downgrade?: unknown }
    invite_code      = typeof body.invite_code === 'string' ? body.invite_code.trim() : ''
    confirm_downgrade = body.confirm_downgrade === true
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

  // - peek BEFORE consuming so we can run the extend-window + downgrade gates without burning the   - \\
  // - code on a rejected attempt. peek is read-only and ignores already-used rows, so the early     - \\
  // - 'INVALID_INVITE' branch here is the same shape as the post-consume one below.                  - \\
  const peek = await invite_code_peek(invite_code)
  if (!peek) {
    return NextResponse.json(models.err_response('Invalid or expired invite code', 'INVALID_INVITE'), { status: 400, headers: hdrs })
  }

  const __now = Math.floor(Date.now() / 1000)

  // - 3-day extend window gate. free + expired accounts bypass: free has no expiry to extend, and    - \\
  // - expired (expiry_date_unix in the past) is the recovery path so users can renew at any time.    - \\
  if (account.plan !== 'free' && account.expiry_date_unix > __now) {
    const __days_to_exp = (account.expiry_date_unix - __now) / __SECONDS_PER_DAY
    if (__days_to_exp > __EXTEND_WINDOW_DAYS) {
      const __eligible_at = account.expiry_date_unix - (__EXTEND_WINDOW_DAYS * __SECONDS_PER_DAY)
      return NextResponse.json(
        models.err_response(
          `Extend is only available within ${__EXTEND_WINDOW_DAYS} days of expiry. Try again after ${new Date(__eligible_at * 1000).toUTCString()}.`,
          'EXTEND_TOO_EARLY',
        ),
        { status: 403, headers: hdrs },
      )
    }
  }

  // - downgrade detection: new plan rank strictly lower than current. only fires for paid accounts;  - \\
  // - free → any-paid is always an upgrade.                                                           - \\
  const __is_downgrade = plan_rank(peek.plan) < plan_rank(account.plan as account_plan)

  // - peek.expiry_date_unix is `__now + duration_seconds`, so this derives the base duration without  - \\
  // - changing the DAL signature.                                                                      - \\
  const __base_duration_days = Math.max(0, Math.round((peek.expiry_date_unix - __now) / __SECONDS_PER_DAY))

  // - carryover math: keep a proportional share of the remaining higher-plan days on the lower tier.  - \\
  // - ratio < 1 because plan_value(lower) < plan_value(higher). guarded with Math.max so an expired    - \\
  // - account doesn't go negative, and the plan_value(current)===0 case (current=free) is ruled out   - \\
  // - earlier by the downgrade check.                                                                   - \\
  function __carryover_days(current_plan: account_plan, new_plan: account_plan, current_expiry: number): number {
    const __current_val = plan_value(current_plan)
    if (__current_val === 0) return 0
    const __remaining_days = Math.max(0, (current_expiry - __now) / __SECONDS_PER_DAY)
    const __ratio          = plan_value(new_plan) / __current_val
    return Math.floor(__remaining_days * __ratio)
  }

  // - two-phase: downgrade without confirmation surfaces a preview (200 OK with requires_confirmation) - \\
  // - and does NOT consume the code. client re-POSTs with confirm_downgrade=true to commit.             - \\
  if (__is_downgrade && !confirm_downgrade) {
    const __extra_days       = __carryover_days(account.plan as account_plan, peek.plan, account.expiry_date_unix)
    const __projected_expiry = __now + (__base_duration_days * __SECONDS_PER_DAY) + (__extra_days * __SECONDS_PER_DAY)

    return NextResponse.json(
      models.ok_response({
        requires_confirmation: 'downgrade' as const,
        current_plan         : account.plan,
        new_plan             : peek.plan,
        current_expiry_unix  : account.expiry_date_unix,
        base_duration_days   : __base_duration_days,
        extra_days_carried   : __extra_days,
        projected_expiry_unix: __projected_expiry,
      }),
      { headers: hdrs },
    )
  }

  // - upgrade / sidegrade / confirmed-downgrade: consume the code atomically. between the peek above  - \\
  // - and this call another caller could win the race; invite_code_redeem returns null in that case   - \\
  // - and we surface the same INVALID_INVITE the client already handles.                                - \\
  const result = await invite_code_redeem(invite_code, account_uuid)
  if (!result) {
    return NextResponse.json(models.err_response('Invalid or expired invite code', 'INVALID_INVITE'), { status: 400, headers: hdrs })
  }

  // - final expiry: on downgrade tack on the carryover; on upgrade/sidegrade use the code's base. - \\
  let final_expiry  = result.expiry_date_unix
  let extra_carried = 0
  if (__is_downgrade) {
    extra_carried = __carryover_days(account.plan as account_plan, result.plan, account.expiry_date_unix)
    final_expiry  = result.expiry_date_unix + (extra_carried * __SECONDS_PER_DAY)
  }

  await account_registry.registry_update_plan(account_uuid, result.plan, final_expiry)

  // - persist redeem entry to account's invite_history - \\
  await account_push_invite_history(account_uuid, {
    invite_code: invite_code.trim().toUpperCase(),
    plan       : result.plan,
    invited_by : result.created_by,
    redeemed_at: __now,
  }).catch(() => {})

  const res = NextResponse.json(
    models.ok_response({
      plan              : result.plan,
      invited_by        : result.created_by,
      expiry_date_unix  : final_expiry,
      downgraded        : __is_downgrade,
      extra_days_carried: extra_carried,
    }),
    { headers: hdrs },
  )

  // - re-issue the session with the renewed plan + expiry so the read-only gate (middleware reads  - \\
  // - exp_unix from the JWT) lifts immediately, without a re-login. strip reserved JWT claims        - \\
  // - (iat/exp/token_type) before re-minting; mint helpers re-stamp them.                            - \\
  try {
    const { iat: _iat, exp: _exp, token_type: _tt, ...claims } = session_payload
    const new_payload = { ...claims, role: result.plan, exp_unix: final_expiry }
    const [access_token, refresh_token] = await Promise.all([
      cookies.mint_access_token(new_payload),
      cookies.mint_refresh_token({ ...new_payload, token_type: 'refresh' }),
    ])
    cookies.set_session_cookies(res, access_token, refresh_token)
  } catch { /* non-fatal — plan is updated; session refreshes on next login at worst - \\ */ }

  return res

}
