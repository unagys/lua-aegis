// - auth cookie helpers: mint tokens, set/clear all session cookies - \\

import { NextRequest, NextResponse } from 'next/server'
import { SignJWT }                   from 'jose'
import { __session_ttl_s,
         __refresh_ttl_s,
         __device_id_ttl_s }        from '@/lib/constants'
import { req_secret,
         req_secret_strict }        from '@/lib/env'

// - use Secure flag in production only - \\
const __is_prod = process.env.NODE_ENV === 'production'

// - cross-subdomain cookie domain. set to .luaegis.net in prod so api.luaegis.net responses can - \\
// - read session cookies that were minted at luaegis.net (dashboard JS makes cross-origin calls). - \\
// - dev: undefined → no Domain attribute → cookies scoped per-origin (localhost is single-host so - \\
// - that's fine).                                                                                  - \\
// - override via NEXT_PUBLIC_COOKIE_DOMAIN if you self-host on a different parent domain.            - \\
function __cookie_domain(): string | undefined {

  if (!__is_prod) return undefined
  const __override = (process.env.NEXT_PUBLIC_COOKIE_DOMAIN ?? '').trim()
  if (__override) return __override
  return '.luaegis.net'

}

/**
 * @description generate a cryptographically random hex string
 * @param {number} bytes - number of random bytes (default 32)
 * @returns {string} hex string
 */
export function gen_token(bytes = 32): string {
  const arr = new Uint8Array(bytes)
  crypto.getRandomValues(arr)
  return Array.from(arr).map(b => b.toString(16).padStart(2, '0')).join('')
}

/**
 * @description mint a short-lived JWT access token (JWT_SECRET, 15 min)
 * @param {Record<string, unknown>} payload
 * @returns {Promise<string>}
 */
export async function mint_access_token(payload: Record<string, unknown>): Promise<string> {
  const secret = new TextEncoder().encode(req_secret('JWT_SECRET', 'dev-secret-change-me'))
  return new SignJWT(payload)
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuedAt()
    .setExpirationTime(`${__session_ttl_s}s`)
    .sign(secret)
}

/**
 * @description mint a long-lived JWT refresh token (JWT_REFRESH_SECRET, 30 days)
 * @param {Record<string, unknown>} payload
 * @returns {Promise<string>}
 */
export async function mint_refresh_token(payload: Record<string, unknown>): Promise<string> {
  // - SECURITY: refresh secret MUST be distinct from access secret. previously fell back to        - \\
  // - JWT_SECRET if JWT_REFRESH_SECRET was missing — that collapsed cryptographic separation,      - \\
  // - so an access-secret leak would let attackers mint refresh tokens too. strict variant rejects  - \\
  // - known-weak fallbacks in production.                                                            - \\
  const secret = new TextEncoder().encode(
    req_secret_strict('JWT_REFRESH_SECRET', 'dev-refresh-secret-change-me-in-production-0000000000000000'),
  )
  return new SignJWT(payload)
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuedAt()
    .setExpirationTime(`${__refresh_ttl_s}s`)
    .sign(secret)
}

/**
 * @description resolve device_id from existing cookie, or generate a fresh UUID v4
 * @param {NextRequest} req
 * @returns {string}
 */
export function resolve_device_id(req: NextRequest): string {
  return req.cookies.get('__device_id__')?.value ?? crypto.randomUUID()
}

export interface auth_cookie_opts {
  access_token : string
  refresh_token: string
  device_id    : string
  flags       ?: string
}

/**
 * @description set all auth cookies on a NextResponse.
 *   PR-2 changes:
 *   - SameSite=Lax (was Strict) so cookies traverse cross-subdomain navigation (login redirect,
 *     OAuth callback). Strict would drop the cookie on first cross-origin hop.
 *   - Domain=.luaegis.net in prod so api.luaegis.net + ads.luaegis.net + loader.luaegis.net all
 *     receive the session cookies. Required for the dashboard-on-luaegis-net + JSON-API-on-api-
 *     luaegis-net split.
 *   - The legacy `__csrf_token__` cookie is GONE — CSRF is now per-response X-CSRF-Token header
 *     (see core/security/csrf_token.ts). Setting a JS-readable cookie with Domain=.luaegis.net
 *     would leak the token to ads/loader subdomains, defeating the purpose.
 * @param {NextResponse} res
 * @param {auth_cookie_opts} opts
 * @returns {void}
 */
export function set_auth_cookies(res: NextResponse, opts: auth_cookie_opts): void {
  const { access_token, refresh_token, device_id, flags } = opts
  const __domain = __cookie_domain()

  // - access token: 15-min, httpOnly, Lax + Domain=.luaegis.net - \\
  res.cookies.set('__atmc__sess__', access_token, {
    httpOnly: true,
    secure  : __is_prod,
    sameSite: 'lax',
    path    : '/',
    domain  : __domain,
    maxAge  : __session_ttl_s,
  })

  // - refresh token: 30-day, httpOnly, Lax + Domain=.luaegis.net - \\
  res.cookies.set('__atmc__ref__', refresh_token, {
    httpOnly: true,
    secure  : __is_prod,
    sameSite: 'lax',
    path    : '/',
    domain  : __domain,
    maxAge  : __refresh_ttl_s,
  })

  // - device fingerprint: 1-year, httpOnly, Lax + Domain=.luaegis.net - \\
  res.cookies.set('__device_id__', device_id, {
    httpOnly: true,
    secure  : __is_prod,
    sameSite: 'lax',
    path    : '/',
    domain  : __domain,
    maxAge  : __device_id_ttl_s,
  })

  // - feature flags: non-httpOnly (JS-readable), Lax, session-only - \\
  // - flags are non-secret; Domain=.luaegis.net is fine since other subdomains can also read it. - \\
  res.cookies.set('__flags__', flags ?? 'beta_ui:true,dark_mode:true', {
    httpOnly: false,
    secure  : __is_prod,
    sameSite: 'lax',
    path    : '/',
    domain  : __domain,
  })
}

// - referral attribution cookie TTL (30 days). set at /join?ref=<code>, read once at signup. - \\
const __referral_cookie_ttl_s = 60 * 60 * 24 * 30

/**
 * @description stash a referral share code so it survives the Discord OAuth round-trip and is read at
 *   signup-complete. httpOnly (server-only), Lax, Domain=.luaegis.net so the /join landing on
 *   luaegis.net and the signup finalise on any subdomain share it.
 * @param {NextResponse} res
 * @param {string} code
 * @returns {void}
 */
export function set_referral_cookie(res: NextResponse, code: string): void {
  res.cookies.set('__atmc__ref', code, {
    httpOnly: true,
    secure  : __is_prod,
    sameSite: 'lax',
    path    : '/',
    domain  : __cookie_domain(),
    maxAge  : __referral_cookie_ttl_s,
  })
}

/**
 * @description drop the referral cookie once it's been consumed at signup (or is no longer needed).
 * @param {NextResponse} res
 * @returns {void}
 */
export function clear_referral_cookie(res: NextResponse): void {
  res.cookies.set('__atmc__ref', '', {
    httpOnly: true,
    secure  : __is_prod,
    sameSite: 'lax',
    path    : '/',
    domain  : __cookie_domain(),
    maxAge  : 0,
  })
}

/**
 * @description re-issue ONLY the access + refresh session tokens (leaving device/flags as-is).
 *   used when re-minting a session in place — e.g. after a plan renewal, so the JWT's exp_unix claim
 *   reflects the new expiry and the read-only gate lifts without a re-login.
 * @param {NextResponse} res
 * @param {string} access_token
 * @param {string} refresh_token
 * @returns {void}
 */
export function set_session_cookies(res: NextResponse, access_token: string, refresh_token: string): void {

  const __domain = __cookie_domain()

  res.cookies.set('__atmc__sess__', access_token, {
    httpOnly: true,
    secure  : __is_prod,
    sameSite: 'lax',
    path    : '/',
    domain  : __domain,
    maxAge  : __session_ttl_s,
  })

  res.cookies.set('__atmc__ref__', refresh_token, {
    httpOnly: true,
    secure  : __is_prod,
    sameSite: 'lax',
    path    : '/',
    domain  : __domain,
    maxAge  : __refresh_ttl_s,
  })

}

/**
 * @description clear all session-related cookies on sign-out. emits TWO Set-Cookie headers per
 *   name so the browser drops every variant the server might have minted:
 *     1) Domain=.luaegis.net  — current PR-2 cookies (set by set_auth_cookies / set_session_cookies)
 *     2) no Domain attribute  — host-only cookies. covers (a) pre-PR-2 sessions still in browsers
 *        and (b) the cookies the middleware's silent-refresh path used to emit (no Domain) before
 *        the bug was fixed — those linger on api.luaegis.net until manually cleared.
 *   __device_id__ and __flags__ are now cleared too — they're not auth credentials but they leak
 *   identity / state across sign-out otherwise. legacy __csrf_token__ kept in the list for the
 *   same reason as before (pre-PR-2 carryover).
 *   IMPLEMENTATION NOTE: NextResponse.cookies.set() dedupes by name only — calling it twice with
 *   the same name and different domains just overwrites the previous entry. raw header append
 *   bypasses that and emits two genuine Set-Cookie headers the browser treats as distinct deletions.
 * @param {NextResponse} res
 * @returns {void}
 */
export function clear_auth_cookies(res: NextResponse): void {
  const __domain = __cookie_domain()
  const __names = ['__atmc__sess__', '__atmc__ref__', '__device_id__', '__flags__', '__csrf_token__', '__atmc__dc_signup__', '__atmc__signup_ctx__', '__atmc__signup_ui__', '__atmc__oauth_state__', '__atmc__ref']

  const __mk = (name: string, with_domain: boolean): string => {
    const parts = [`${name}=`, 'Path=/', 'Max-Age=0', 'SameSite=Lax']
    if (with_domain && __domain) parts.push(`Domain=${__domain}`)
    if (__is_prod) parts.push('Secure')
    return parts.join('; ')
  }

  for (const name of __names) {
    // - 1) clear the Domain=.luaegis.net variant (current cookies). - \\
    res.headers.append('Set-Cookie', __mk(name, true))
    // - 2) clear the host-only variant. only meaningful when we ALSO use Domain (prod) — in dev    - \\
    // -    there's only the host-only variant and the first set above already covers it.           - \\
    if (__domain) {
      res.headers.append('Set-Cookie', __mk(name, false))
    }
  }
}
