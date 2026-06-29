import { NextRequest, NextResponse }     from 'next/server'
import { z }                             from 'zod'
import * as rate_limit                   from '@core/security/rateLimit'
import * as models                       from '@/models'
import * as cookies                      from '@core/security/cookies'
import * as csrf_token_mint              from '@core/security/csrf_token'
import { verify_cookie }                 from '@core/security/cookie_session'
import { account_by_id, account_by_email,
         account_update }                from '@core/database/dal/accounts'
import { hash_password, verify_password,
         password_too_common,
         __password_min_len,
         __password_max_len }            from '@core/crypto/password'
import { issue_auth_token }              from '@core/database/dal/auth_tokens'
import { send_verification_email }       from '@core/integrations/email/resend'
import { build_session_claims,
         is_account_secured }            from '@core/auth/session_claims'
import type { account_record }           from '@/models/db'

const __verify_ttl_s = 24 * 60 * 60

const __schema = z.object({
  email           : z.string().min(3).max(254).email().transform(s => s.trim().toLowerCase()).optional(),
  password        : z.string().min(__password_min_len).max(__password_max_len).optional(),
  current_password: z.string().min(1).max(__password_max_len).optional(),
})

/**
 * @description re-mint the session cookie with fresh claims after a credential change, so secured /
 *   cred_epoch / email update without a re-login. mirrors the claim shape used by sign-in + by-discord.
 * @param {NextResponse}   res
 * @param {account_record} account - the freshly-read account row
 * @returns {Promise<void>}
 */
async function __remint_session(res: NextResponse, account: account_record): Promise<void> {

  const claims = build_session_claims({
    sub              : account.id,
    discord_id       : account.discord_id,
    username         : account.username,
    handle           : account.handle,
    email            : account.email,
    avatar           : account.avatar,
    custom_avatar_url: account.custom_avatar_url ?? null,
    role             : account.plan,
    exp_unix         : account.expiry_date_unix,
    provider         : 'password',
    has_password     : !!account.password_hash,
    email_verified   : account.email_verified === true,
    cred_epoch       : account.cred_epoch ?? 0,
  })
  const [access_token, refresh_token] = await Promise.all([
    cookies.mint_access_token(claims),
    cookies.mint_refresh_token({ ...claims, token_type: 'refresh' }),
  ])
  cookies.set_session_cookies(res, access_token, refresh_token)
  res.headers.set('X-CSRF-Token', await csrf_token_mint.mint_csrf(account.id))

}

/**
 * @description POST /api/v3/me/credentials — set or change the signed-in account's password (and, for
 *   an account that hasn't secured yet, its login email). two modes:
 *     - onboarding (no password yet): { email, password } → sets both, emails a verification link.
 *       this is the forced-migration path for legacy Discord/login-key accounts.
 *     - change (password already set): { current_password, password? , email? } → current password is
 *       re-checked first; a new password rotates cred_epoch (kills older sessions); an email change is
 *       only honoured while the account is still unverified (fixing a sign-up typo) and re-triggers
 *       verification.
 *   SECURITY: cookie session auth ONLY (verify_cookie, never a Bearer header). this endpoint sits under
 *   the /api/v3/me bot-route prefix, so middleware lets a Bearer call skip cookie auth — requiring the
 *   cookie here means a bot api_key can't set another account's password. re-mints the session on success.
 * @param {NextRequest} req
 * @returns {NextResponse} 200 | 400 | 401 | 409 | 422 | 429
 */
export async function handle_me_set_credentials(req: NextRequest): Promise<NextResponse> {

  const user_id = await verify_cookie(req)
  if (!user_id) {
    return NextResponse.json(models.err_response('Unauthorized', 'UNAUTHORIZED'), { status: 401 })
  }

  // - per-account brake on current-password guessing. - \\
  const rl = rate_limit.check_rate_limit(rate_limit.rl_key_credential('set_creds', user_id), 60_000, 10)
  if (!rl.allowed) {
    return NextResponse.json(models.err_response('Too many attempts — try again shortly', 'RATE_LIMIT'), { status: 429 })
  }

  let body: unknown
  try { body = await req.json() }
  catch { return NextResponse.json(models.err_response('Invalid JSON', 'BAD_REQUEST'), { status: 400 }) }

  const parsed = __schema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json(models.err_response('Invalid payload', 'VALIDATION'), { status: 422 })
  }
  const { email, password, current_password } = parsed.data

  const account = await account_by_id(user_id)
  if (!account) {
    return NextResponse.json(models.err_response('Account not found', 'NOT_FOUND'), { status: 404 })
  }

  const has_password = !!account.password_hash
  const patch: Partial<account_record> = {}
  let   email_to_verify: string | null = null

  // - changing an existing password (or email on an already-secured account) requires the current     - \\
  // - password as a sudo check. uniform 401 so a wrong current password can't be distinguished.       - \\
  if (has_password) {
    if (!current_password || !(await verify_password(current_password, account.password_hash as string))) {
      return NextResponse.json(models.err_response('Current password is incorrect', 'UNAUTHORIZED'), { status: 401 })
    }
  }

  // - new password. required for onboarding; optional for a change (e.g. fixing an email typo only). - \\
  if (password) {
    if (password_too_common(password)) {
      return NextResponse.json(models.err_response('Choose a less common password', 'WEAK_PASSWORD'), { status: 422 })
    }
    patch.password_hash = await hash_password(password)
    patch.cred_epoch    = (account.cred_epoch ?? 0) + 1
  } else if (!has_password) {
    // - onboarding MUST set a password. - \\
    return NextResponse.json(models.err_response('A password is required', 'VALIDATION'), { status: 422 })
  }

  // - email: settable while onboarding, or to fix a typo before verifying. an already-verified account - \\
  // - keeps its email here (a full email-change flow is out of scope for this endpoint).               - \\
  const __current_email = (account.email ?? '').toLowerCase()
  if (email && email !== __current_email) {
    if (account.email_verified) {
      return NextResponse.json(models.err_response('Email is already verified and cannot be changed here', 'EMAIL_LOCKED'), { status: 400 })
    }
    // - block setting an email that ANY other account holds (verified OR not) — otherwise a Discord-only - \\
    // - account could squat an unverified victim email here. self (clash.id === account.id) is fine.     - \\
    const clash = await account_by_email(email)
    if (clash && clash.id !== account.id) {
      return NextResponse.json(models.err_response('That email is already in use', 'EMAIL_TAKEN'), { status: 409 })
    }
    patch.email          = email
    patch.email_verified = false
    email_to_verify      = email
  } else if (!has_password && !account.email_verified) {
    // - onboarding with the account's existing (unverified) email → still needs verification. - \\
    email_to_verify = account.email
  }

  if (Object.keys(patch).length === 0 && !email_to_verify) {
    return NextResponse.json(models.err_response('Nothing to update', 'NO_CHANGE'), { status: 400 })
  }

  await account_update(user_id, patch)

  // - send a fresh verification link when an email still needs proving. - \\
  if (email_to_verify) {
    const token = await issue_auth_token(user_id, 'verify', __verify_ttl_s)
    if (token) await send_verification_email(email_to_verify, account.username, token).catch(() => {})
  }

  // - the updated row, without a second round-trip: the loaded account overlaid with the patch we     - \\
  // - just wrote. account_update returns void, so this reconstructs the post-write state locally.       - \\
  const fresh = { ...account, ...patch }
  const res   = NextResponse.json(
    models.ok_response({
      secured             : is_account_secured(!!fresh.password_hash, fresh.email_verified === true, fresh.discord_id),
      pending_verification: !!email_to_verify,
    }),
    { status: 200 },
  )
  await __remint_session(res, fresh)
  return res

}
