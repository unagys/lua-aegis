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
  csrf_token   : string
  device_id    : string
  flags       ?: string
}

/**
 * @description set all five auth cookies on a NextResponse
 * @param {NextResponse} res
 * @param {auth_cookie_opts} opts
 * @returns {void}
 */
export function set_auth_cookies(res: NextResponse, opts: auth_cookie_opts): void {
  const { access_token, refresh_token, csrf_token, device_id, flags } = opts

  // - access token: 15-min, httpOnly, Strict - \\
  res.cookies.set('__atmc__sess__', access_token, {
    httpOnly: true,
    secure  : __is_prod,
    sameSite: 'strict',
    path    : '/',
    maxAge  : __session_ttl_s,
  })

  // - refresh token: 30-day, httpOnly, Strict - \\
  res.cookies.set('__atmc__ref__', refresh_token, {
    httpOnly: true,
    secure  : __is_prod,
    sameSite: 'strict',
    path    : '/',
    maxAge  : __refresh_ttl_s,
  })

  // - csrf: non-httpOnly (double-submit pattern), Strict, session-only - \\
  res.cookies.set('__csrf_token__', csrf_token, {
    httpOnly: false,
    secure  : __is_prod,
    sameSite: 'strict',
    path    : '/',
  })

  // - device fingerprint: 1-year, httpOnly, Lax - \\
  res.cookies.set('__device_id__', device_id, {
    httpOnly: true,
    secure  : __is_prod,
    sameSite: 'lax',
    path    : '/',
    maxAge  : __device_id_ttl_s,
  })

  // - feature flags: non-httpOnly (JS-readable), Lax, session-only - \\
  res.cookies.set('__flags__', flags ?? 'beta_ui:true,dark_mode:true', {
    httpOnly: false,
    secure  : __is_prod,
    sameSite: 'lax',
    path    : '/',
  })
}

/**
 * @description re-issue ONLY the access + refresh session tokens (leaving csrf/device/flags as-is).
 *   used when re-minting a session in place — e.g. after a plan renewal, so the JWT's exp_unix claim
 *   reflects the new expiry and the read-only gate lifts without a re-login.
 * @param {NextResponse} res
 * @param {string} access_token
 * @param {string} refresh_token
 * @returns {void}
 */
export function set_session_cookies(res: NextResponse, access_token: string, refresh_token: string): void {

  res.cookies.set('__atmc__sess__', access_token, {
    httpOnly: true,
    secure  : __is_prod,
    sameSite: 'strict',
    path    : '/',
    maxAge  : __session_ttl_s,
  })

  res.cookies.set('__atmc__ref__', refresh_token, {
    httpOnly: true,
    secure  : __is_prod,
    sameSite: 'strict',
    path    : '/',
    maxAge  : __refresh_ttl_s,
  })

}

/**
 * @description clear all auth cookies on sign-out (also clears legacy cookie name)
 * @param {NextResponse} res
 * @returns {void}
 */
export function clear_auth_cookies(res: NextResponse): void {
  for (const name of ['__atmc__sess__', '__atmc__ref__', '__csrf_token__']) {
    res.cookies.delete(name)
  }
}
