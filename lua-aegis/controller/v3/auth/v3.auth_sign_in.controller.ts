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
import { is_account_banned }                from '@core/security/account_access'
import * as env                             from '@/lib/env'
import { __rl_api_public }                  from '@/lib/constants'

const __schema = z.object({
  api_key: z.string().min(1).max(128),
})

/**
 * @description POST /api/v3/auth/sign-in — authenticate a user via api_key, returns session cookie
 * @param {NextRequest} req - incoming request with { api_key } body + headers
 * @returns {NextResponse} 200 ok with Set-Cookie | 4xx error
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

  const parsed = __schema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json(models.err_response('Invalid payload', 'VALIDATION'), { status: 422, headers: hdrs })
  }

  const { api_key } = parsed.data

  // - credential-type guard: 64-hex strings are developer_api_tokens (Bearer-only). reject early - \\
  // - with a clear pointer instead of silently failing the accounts.api_key lookup as "Invalid     - \\
  // - credentials" (which would leave the user confused about why a token from /settings/api_tokens - \\
  // - doesn't work for sign-in). login_key is always 32 hex; tokens are always 64 hex.              - \\
  if (/^[0-9a-f]{64}$/i.test(api_key)) {
    return NextResponse.json(
      models.err_response('API tokens cannot be used for sign-in — use your login key from /settings/profile', 'API_TOKEN_AS_LOGIN_KEY'),
      { status: 400, headers: hdrs },
    )
  }

  const user_agent  = req.headers.get('user-agent') ?? 'unknown'
  const cookie      = req.headers.get('cookie')      ?? ''
  const ip_hash     = await hash.hash_ip(ip, env.session_secret())

  audit.audit_log({
    event   : 'auth.login',
    ip_hash,
    metadata: { key_prefix: api_key.slice(0, 6), has_cookie: cookie.length > 0, user_agent },
  })

  // - look up account by API key. SECURITY: re-verify with timingSafeEqual on the resolved key   - \\
  // - so that a found-but-mismatching record (shouldn't happen with the SQL .eq, but defense-in- - \\
  // - depth against future ORM behavior change) doesn't pass on partial match. uniform error      - \\
  // - copy ('Invalid credentials') so the response shape doesn't distinguish between "no such     - \\
  // - account" and "account exists but suspended" — bruteforce can't enumerate keys-that-exist.    - \\
  const __invalid = NextResponse.json(models.err_response('Invalid credentials', 'UNAUTHORIZED'), { status: 401, headers: hdrs })
  const account   = await accounts.account_by_api_key(api_key)
  if (!account || !account.api_key) return __invalid
  const __probe   = Buffer.from(api_key)
  const __stored  = Buffer.from(account.api_key)
  if (__probe.length !== __stored.length || !timingSafeEqual(__probe, __stored)) return __invalid

  // - banned accounts can't sign in. uniform 'Invalid credentials' (see comment above) so the - \\
  // - response shape can't distinguish suspended from non-existent.                            - \\
  if (is_account_banned(account.status)) {
    audit.audit_log({ event: 'auth.failure', ip_hash, metadata: { reason: 'account_banned', account_id: account.id } })
    return __invalid
  }

  // - per-account brute-force gate. each account has its own bucket so a successful login on the - \\
  // - real key resets the counter; many failed attempts against the same key prefix lock that key - \\
  // - independently of the source IP. closes the rotated-IP brute-force vector that per-IP alone   - \\
  // - couldn't catch.                                                                               - \\
  const __per_acct_rl = rate_limit.check_rate_limit(
    rate_limit.rl_key_credential('sign-in', account.id),
    5 * 60 * 1000,
    20,
  )
  if (!__per_acct_rl.allowed) {
    audit.audit_log({
      event   : 'auth.failure',
      ip_hash,
      metadata: { reason: 'sign_in_per_account_rate_limit', account_id: account.id },
    })
    return __invalid
  }

  // - mirror the by-discord flow so the topbar/avatar render with the user's discord identity, not just initials - \\
  const jwt_payload                   = {
    sub       : account.id,
    discord_id: account.discord_id,
    username  : account.username,
    handle    : account.handle,
    email     : account.email,
    avatar    : account.avatar,
    role      : account.plan,
    // - account plan-expiry timestamp (unix s, 0 = never). middleware reads this to enforce the   - \\
    // - read-only gate on cookie writes without a DB hit. carried across silent refresh.            - \\
    exp_unix  : account.expiry_date_unix,
    provider  : 'api_key',
  }
  const [access_token, refresh_token] = await Promise.all([
    cookies.mint_access_token(jwt_payload),
    cookies.mint_refresh_token({ ...jwt_payload, token_type: 'refresh' }),
  ])

  const device_id  = cookies.resolve_device_id(req)

  const res = NextResponse.json(models.ok_response({ redirect: '/dashboard' }), { status: 200, headers: hdrs })
  cookies.set_auth_cookies(res, { access_token, refresh_token, device_id })
  // - mint a fresh CSRF token bound to this user_id and return it via X-CSRF-Token header. - \\
  // - dashboard JS stores it in memory and echoes via x-csrf-token request header on mutating - \\
  // - calls. token rotates on every sign-in / refresh / /auth/me, with a 15min TTL.            - \\
  res.headers.set('X-CSRF-Token', await csrf_token_mint.mint_csrf(account.id))
  return res

}
