import { NextRequest, NextResponse }        from 'next/server'
import { z }                                from 'zod'
import { timingSafeEqual }                  from 'node:crypto'
import * as rate_limit                      from '@core/security/rateLimit'
import * as middleware                      from '@core/security/requestGuard'
import * as cookies                         from '@core/security/cookies'
import * as csrf_token_mint                 from '@core/security/csrf_token'
import * as models                          from '@/models'
import * as audit                           from '@core/logger/audit'
import * as hash                            from '@core/crypto/hash'
import * as accounts                        from '@core/database/dal/accounts'
import { verify_password, dummy_verify,
         __password_max_len }               from '@core/crypto/password'
import { build_session_claims }             from '@core/auth/session_claims'
import { is_account_banned }                from '@core/security/account_access'
import type { account_record }              from '@/models/db'
import * as env                             from '@/lib/env'
import { __rl_api_public }                  from '@/lib/constants'

// - sign-in accepts EITHER an email+password pair (the primary flow) OR a 32-hex login key (kept for - \\
// - CLI login + the user-bot register flow). the controller branches on which fields are present.     - \\
const __key_schema   = z.object({ api_key: z.string().min(1).max(128) })
const __email_schema = z.object({
  email   : z.string().min(3).max(254).email().transform(s => s.trim().toLowerCase()),
  password: z.string().min(1).max(__password_max_len),
})

/**
 * @description build the session claim object shared by both sign-in paths. secured = has a password
 *   AND a verified email — drives the middleware read-only softener. cred_epoch rides along so a later
 *   password reset can invalidate this session (checked at /auth/me).
 * @param {account_record} account
 * @param {string}         provider - 'password' | 'api_key'
 * @returns {Record<string, unknown>}
 */
function __claims_for(account: account_record, provider: string): Record<string, unknown> {

  return build_session_claims({
    sub              : account.id,
    discord_id       : account.discord_id,
    username         : account.username,
    handle           : account.handle,
    email            : account.email,
    avatar           : account.avatar,
    custom_avatar_url: account.custom_avatar_url ?? null,
    role             : account.plan,
    exp_unix         : account.expiry_date_unix,
    provider,
    has_password     : !!account.password_hash,
    email_verified   : account.email_verified === true,
    cred_epoch       : account.cred_epoch ?? 0,
  })

}

/**
 * @description mint the session cookies + CSRF header for an authenticated account and return the
 *   success response. shared tail of both sign-in paths.
 * @param {NextRequest}     req
 * @param {account_record}  account
 * @param {string}          provider
 * @param {Record<string,string>} hdrs - rate-limit headers to echo
 * @returns {Promise<NextResponse>}
 */
async function __issue_session(req: NextRequest, account: account_record, provider: string, hdrs: Record<string, string>): Promise<NextResponse> {

  const claims                        = __claims_for(account, provider)
  const [access_token, refresh_token] = await Promise.all([
    cookies.mint_access_token(claims),
    cookies.mint_refresh_token({ ...claims, token_type: 'refresh' }),
  ])
  const device_id = cookies.resolve_device_id(req)

  const res = NextResponse.json(models.ok_response({ redirect: '/dashboard' }), { status: 200, headers: hdrs })
  cookies.set_auth_cookies(res, { access_token, refresh_token, device_id })
  res.headers.set('X-CSRF-Token', await csrf_token_mint.mint_csrf(account.id))
  return res

}

/**
 * @description POST /api/v3/auth/sign-in — authenticate via email+password (primary) or 32-hex login
 *   key, returning a session cookie. wrong credentials get a uniform 'Invalid credentials' (no
 *   enumeration); an unverified email is only revealed AFTER the password checks out.
 * @param {NextRequest} req
 * @returns {NextResponse} 200 | 4xx
 */
export async function handle_auth_sign_in(req: NextRequest): Promise<NextResponse> {

  const ip   = middleware.get_client_ip(req)
  const rl   = rate_limit.check_rate_limit(`sign-in:${ip}`, __rl_api_public.window_ms, __rl_api_public.max)
  const hdrs = rate_limit.rate_limit_headers(__rl_api_public.max, rl.remaining, rl.reset_ms)

  if (!rl.allowed) {
    return NextResponse.json(models.err_response('Invalid credentials', 'UNAUTHORIZED'), { status: 401, headers: hdrs })
  }

  const guard = middleware.guard_request(req, { require_json: true })
  if (!guard.ok) {
    return NextResponse.json(models.err_response(guard.error, 'BAD_REQUEST'), { status: 400, headers: hdrs })
  }

  let body: unknown
  try { body = await req.json() }
  catch { return NextResponse.json(models.err_response('Invalid JSON', 'BAD_REQUEST'), { status: 400, headers: hdrs }) }

  const __invalid = NextResponse.json(models.err_response('Invalid credentials', 'UNAUTHORIZED'), { status: 401, headers: hdrs })

  // !!! EMAIL + PASSWORD PATH !!! \\
  const email_parse = __email_schema.safeParse(body)
  if (email_parse.success) {
    return handle_email_sign_in(req, email_parse.data, ip, hdrs, __invalid)
  }

  // !!! LOGIN KEY PATH !!! \\
  const key_parse = __key_schema.safeParse(body)
  if (!key_parse.success) {
    return NextResponse.json(models.err_response('Invalid payload', 'VALIDATION'), { status: 422, headers: hdrs })
  }
  return handle_key_sign_in(req, key_parse.data.api_key, ip, hdrs, __invalid)

}

/**
 * @description email + password sign-in. always burns a scrypt verify (real or dummy) so the response
 *   time can't reveal whether the email is registered. an unverified email is reported (with a clear
 *   code) only once the password is correct.
 * @param {NextRequest} req
 * @param {{ email: string; password: string }} creds
 * @param {string} ip
 * @param {Record<string,string>} hdrs
 * @param {NextResponse} invalid - shared uniform 401
 * @returns {Promise<NextResponse>}
 */
async function handle_email_sign_in(
  req    : NextRequest,
  creds  : { email: string; password: string },
  ip     : string,
  hdrs   : Record<string, string>,
  invalid: NextResponse,
): Promise<NextResponse> {

  const ip_hash = await hash.hash_ip(ip, env.session_secret())
  const account = await accounts.account_by_email(creds.email)

  // - no account / no password set → burn equivalent CPU then fail uniform (timing-oracle defense). - \\
  if (!account || !account.password_hash) {
    await dummy_verify()
    audit.audit_log({ event: 'auth.failure', ip_hash, metadata: { reason: 'email_no_match' } })
    return invalid
  }

  // - per-account brute-force brake (independent of source IP). shares the 'sign-in' bucket with the - \\
  // - login-key path so an attacker can't get a fresh 20-attempt budget by switching paths.           - \\
  const acct_rl = rate_limit.check_rate_limit(rate_limit.rl_key_credential('sign-in', account.id), 5 * 60 * 1000, 20)
  if (!acct_rl.allowed) {
    audit.audit_log({ event: 'auth.failure', ip_hash, metadata: { reason: 'sign_in_per_account_rate_limit', account_id: account.id } })
    return invalid
  }

  const ok = await verify_password(creds.password, account.password_hash)
  if (!ok) {
    audit.audit_log({ event: 'auth.failure', ip_hash, metadata: { reason: 'bad_password', account_id: account.id } })
    return invalid
  }

  if (is_account_banned(account.status)) {
    audit.audit_log({ event: 'auth.failure', ip_hash, metadata: { reason: 'account_banned', account_id: account.id } })
    return invalid
  }

  // - password is correct: only NOW is it safe to disclose the unverified state (no enumeration). - \\
  if (!account.email_verified) {
    return NextResponse.json(
      models.err_response('Verify your email before signing in', 'VERIFY_REQUIRED'),
      { status: 403, headers: hdrs },
    )
  }

  audit.audit_log({ event: 'auth.login', ip_hash, metadata: { account_id: account.id, provider: 'password' } })
  return __issue_session(req, account, 'password', hdrs)

}

/**
 * @description 32-hex login-key sign-in (CLI + user-bot register). re-verifies the resolved key with
 *   timingSafeEqual and reuses the uniform-error + per-account brake from the original flow.
 * @param {NextRequest} req
 * @param {string} api_key
 * @param {string} ip
 * @param {Record<string,string>} hdrs
 * @param {NextResponse} invalid - shared uniform 401
 * @returns {Promise<NextResponse>}
 */
async function handle_key_sign_in(
  req    : NextRequest,
  api_key: string,
  ip     : string,
  hdrs   : Record<string, string>,
  invalid: NextResponse,
): Promise<NextResponse> {

  // - 64-hex strings are developer_api_tokens (Bearer-only). reject early with a clear pointer instead - \\
  // - of a confusing 'Invalid credentials'. login_key is always 32 hex; tokens are always 64 hex.      - \\
  if (/^[0-9a-f]{64}$/i.test(api_key)) {
    return NextResponse.json(
      models.err_response('API tokens cannot be used for sign-in — use your login key from /settings/profile', 'API_TOKEN_AS_LOGIN_KEY'),
      { status: 400, headers: hdrs },
    )
  }

  const ip_hash = await hash.hash_ip(ip, env.session_secret())
  audit.audit_log({ event: 'auth.login', ip_hash, metadata: { key_prefix: api_key.slice(0, 6) } })

  const account = await accounts.account_by_api_key(api_key)
  if (!account || !account.api_key) return invalid

  const __probe  = Buffer.from(api_key)
  const __stored = Buffer.from(account.api_key)
  if (__probe.length !== __stored.length || !timingSafeEqual(__probe, __stored)) return invalid

  if (is_account_banned(account.status)) {
    audit.audit_log({ event: 'auth.failure', ip_hash, metadata: { reason: 'account_banned', account_id: account.id } })
    return invalid
  }

  const __per_acct_rl = rate_limit.check_rate_limit(rate_limit.rl_key_credential('sign-in', account.id), 5 * 60 * 1000, 20)
  if (!__per_acct_rl.allowed) {
    audit.audit_log({ event: 'auth.failure', ip_hash, metadata: { reason: 'sign_in_per_account_rate_limit', account_id: account.id } })
    return invalid
  }

  return __issue_session(req, account, 'api_key', hdrs)

}
