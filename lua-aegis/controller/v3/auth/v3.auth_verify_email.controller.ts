import { NextRequest, NextResponse }     from 'next/server'
import * as rate_limit                   from '@core/security/rateLimit'
import * as middleware                   from '@core/security/requestGuard'
import * as models                       from '@/models'
import { account_by_id, account_update,
         account_push_invite_history }   from '@core/database/dal/accounts'
import { consume_auth_token }            from '@core/database/dal/auth_tokens'
import { invite_code_claim_atomic,
         invite_code_set_used_by }       from '@core/database/dal/invite_codes'
import { mint_api_key_for }              from '@/controller/v3/developers/v3.developers_apikey.controller'
import * as env                          from '@/lib/env'

// - outcome of one verification attempt. the GET (legacy / direct hit) maps these to /login?verify=     - \\
// - flags; the POST (confirm-page) maps them to a JSON envelope. - \\
type verify_result = 'ok' | 'invalid' | 'expired' | 'email_conflict' | 'error' | 'throttled'

/**
 * @description build a redirect to a path on the app host. links are ALWAYS resolved against the
 *   config-pinned app_url, never a request Host header (host-header poisoning defense).
 * @param {string} path - app-relative path incl. query
 * @returns {NextResponse}
 */
function __redirect(path: string): NextResponse {

  return NextResponse.redirect(new URL(path, env.env.app_url))

}

/**
 * @description core email-verification: throttle → consume the single-use token → mark verified (first,
 *   so an email-collision can't burn the license key) → claim any pending license key + grant its plan →
 *   ensure a login key exists. shared by the GET (legacy redirect) + POST (confirm-page) handlers.
 * @param {string} token - raw verification token
 * @param {string} ip    - client ip, for the per-IP throttle
 * @returns {Promise<verify_result>}
 */
async function __verify_email_token(token: string, ip: string): Promise<verify_result> {

  if (!token) return 'invalid'

  // - per-IP throttle. the 256-bit token already makes guessing pointless; this only caps DB-load from - \\
  // - a flood of junk tokens. generous (30/min) so a corporate link-scanner / shared NAT never trips.  - \\
  if (!rate_limit.check_rate_limit(rate_limit.rl_key_ip('verify_email', ip), 60_000, 30).allowed) {
    return 'throttled'
  }

  const account_id = await consume_auth_token(token, 'verify')
  if (!account_id) return 'expired'

  const account = await account_by_id(account_id)
  if (!account) return 'invalid'

  // - commit the verification FIRST (no plan change yet). if another account already verified this     - \\
  // - email the partial unique index throws 23505 → bounce and DON'T touch the license key.            - \\
  try {
    await account_update(account_id, { email_verified: true })
  } catch (e) {
    const __code = (e as { code?: string }).code
    if (__code === '23505') return 'email_conflict'
    console.log('[ - VERIFY_EMAIL - ] verify update failed:', (e as Error).message)
    return 'error'
  }

  // - claim the license key the user entered at sign-up + grant its plan. for a free / forced-migration - \\
  // - account (no pending key) this whole block is skipped and the existing plan is untouched. a key    - \\
  // - consumed elsewhere meanwhile leaves the account verified on its current plan (redeem later).      - \\
  const pending = account.pending_invite_code
  if (pending) {
    const claim = await invite_code_claim_atomic(pending)
    if (claim) {
      await account_update(account_id, { plan: claim.plan, expiry_date_unix: claim.expiry_date_unix, pending_invite_code: null })
      // - the back-fill + history push are independent once the plan is granted; run them together. - \\
      await Promise.all([
        invite_code_set_used_by(claim.row_uuid, account_id).catch(() => {}),
        account_push_invite_history(account_id, {
          invite_code: pending,
          plan       : claim.plan,
          invited_by : claim.created_by,
          redeemed_at: Math.floor(Date.now() / 1000),
        }).catch(() => {}),
      ])
    } else {
      // - key no longer claimable — clear the pointer so we don't retry a burned key on a re-verify. - \\
      await account_update(account_id, { pending_invite_code: null }).catch(() => {})
    }
  }

  // - make sure a login key exists so the account is usable the moment they sign in. - \\
  await mint_api_key_for(account_id).catch(() => {})

  return 'ok'

}

/**
 * @description GET /api/v3/auth/verify-email?token= — legacy / direct-hit path. consumes the token and
 *   redirects to /login with a status flag. the PRIMARY flow is the confirm-page POST below (which the
 *   verification email now links to), so an email-scanner that pre-fetches the page can't burn the token.
 * @param {NextRequest} req
 * @returns {NextResponse} redirect to /login
 */
export async function handle_auth_verify_email(req: NextRequest): Promise<NextResponse> {

  const token  = req.nextUrl.searchParams.get('token') ?? ''
  const ip     = middleware.get_client_ip(req)
  const result = await __verify_email_token(token, ip)

  if (result === 'ok')        return __redirect('/login?verified=1')
  if (result === 'throttled') return __redirect('/login?verify=error')
  return __redirect(`/login?verify=${result}`)

}

/**
 * @description POST /api/v3/auth/verify-email { token } — the confirm-page consume. the verification
 *   email opens the /verify-email PAGE (a GET that does NOT consume the token); the user's button click
 *   POSTs here to actually consume it. this keeps the single-use token alive through email-scanner /
 *   link-preview prefetches (which only GET). token-authed — the token IS the proof, so no CSRF/session.
 * @param {NextRequest} req
 * @returns {NextResponse} 200 | 400 | 429
 */
export async function handle_auth_verify_email_post(req: NextRequest): Promise<NextResponse> {

  let body: unknown
  try { body = await req.json() }
  catch { return NextResponse.json(models.err_response('Invalid JSON', 'BAD_REQUEST'), { status: 400 }) }

  const token  = typeof (body as { token?: unknown } | null)?.token === 'string' ? (body as { token: string }).token : ''
  const ip     = middleware.get_client_ip(req)
  const result = await __verify_email_token(token, ip)

  if (result === 'ok') {
    return NextResponse.json(models.ok_response({ verified: true }), { status: 200 })
  }
  if (result === 'throttled') {
    return NextResponse.json(models.err_response('Too many attempts — please try again shortly', 'RATE_LIMIT'), { status: 429 })
  }

  const __map: Record<Exclude<verify_result, 'ok' | 'throttled'>, [string, string]> = {
    invalid       : ['This verification link is invalid', 'INVALID'],
    expired       : ['This link has expired or was already used — sign in to request a new one', 'EXPIRED'],
    email_conflict: ['That email is already verified on another account', 'EMAIL_CONFLICT'],
    error         : ['Could not verify your email — please try again', 'ERROR'],
  }
  const [__msg, __code] = __map[result]
  return NextResponse.json(models.err_response(__msg, __code), { status: 400 })

}
