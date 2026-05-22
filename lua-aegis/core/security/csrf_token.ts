// - header-based CSRF token: HMAC-signed `<ts_ms>.<sig_b64url>` carried in X-CSRF-Token. - \\
// - replaces the legacy `__csrf_token__` cookie + double-submit pattern, which can't be    - \\
// - safely shared across subdomains (a Domain=.luaegis.net cookie would leak the token to    - \\
// - every subdomain and let any JS there bypass the gate).                                    - \\
// -                                                                                            - \\
// - mint at: sign-in / refresh / /auth/me — server returns header X-CSRF-Token on success.       - \\
// - store: dashboard JS keeps the token in memory only (NOT cookie/storage) → XSS gets one shot, - \\
// - not persistent. send: client echoes via x-csrf-token request header on POST/PUT/PATCH/DELETE.  - \\
// -                                                                                                 - \\
// - implementation uses Web Crypto (subtle.sign + subtle.verify) so the SAME helpers work in BOTH     - \\
// - the edge runtime (middleware) and the node runtime (controllers). node:crypto would break edge.    - \\

import * as env from '@/lib/env'

// - token TTL: 15min. rotated on every /auth/me (dashboard polls it on focus + interval), so a      - \\
// - compromised token is unusable after 15min even if the attacker never refreshes.                  - \\
const __CSRF_TTL_MS = 15 * 60_000

// - cache the imported CryptoKey so we don't re-derive every request. JWT_SECRET is read lazily   - \\
// - because env may not be ready at module load on edge runtime.                                   - \\
let __cached_csrf_key: CryptoKey | null = null
async function __derive_csrf_key(): Promise<CryptoKey> {

  if (__cached_csrf_key) return __cached_csrf_key
  const __jwt = env.req_secret('JWT_SECRET', 'dev-secret-change-me')
  // - domain-separating prefix: the derived key is HMAC(jwt_secret, 'csrf-token-derive-v1') so a   - \\
  // - forged CSRF token can't be replayed as a JWT signature and vice versa.                       - \\
  const __seed_key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(__jwt),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  )
  const __derived_bytes = await crypto.subtle.sign(
    'HMAC',
    __seed_key,
    new TextEncoder().encode('csrf-token-derive-v1'),
  )
  __cached_csrf_key = await crypto.subtle.importKey(
    'raw',
    __derived_bytes,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  )
  return __cached_csrf_key

}

// - base64url encode ArrayBuffer/Uint8Array. edge runtime has btoa but not Buffer. - \\
function __b64url(bytes: ArrayBuffer): string {

  const __arr = new Uint8Array(bytes)
  let __s = ''
  for (let __i = 0; __i < __arr.length; __i++) __s += String.fromCharCode(__arr[__i])
  return btoa(__s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')

}

/**
 * @description sign a CSRF token bound to user_id. token = `<ts_ms>.<base64url(hmac)>`.
 *   secret derives from JWT_SECRET via a domain-separating prefix so a forged token can't be
 *   replayed as a JWT and vice versa. async because Web Crypto's HMAC sign returns a Promise.
 * @param {string} user_id - JWT sub (uuid)
 * @returns {Promise<string>}
 */
export async function mint_csrf(user_id: string): Promise<string> {

  const __ts      = Date.now()
  const __payload = `csrf-v1:${user_id}:${__ts}`
  const __key     = await __derive_csrf_key()
  const __sig_buf = await crypto.subtle.sign('HMAC', __key, new TextEncoder().encode(__payload))
  return `${__ts}.${__b64url(__sig_buf)}`

}

/**
 * @description verify a CSRF token against the session's user_id. checks shape → ts-not-expired →
 *   constant-time HMAC compare. returns false on any mismatch / parse failure (never throws).
 * @param {string} token
 * @param {string} user_id
 * @returns {Promise<boolean>}
 */
export async function verify_csrf(token: string | null | undefined, user_id: string): Promise<boolean> {

  if (!token || typeof token !== 'string') return false
  const __dot = token.indexOf('.')
  if (__dot <= 0 || __dot >= token.length - 1) return false

  const __ts_str = token.slice(0, __dot)
  const __sig    = token.slice(__dot + 1)
  if (!/^\d{10,15}$/.test(__ts_str))            return false
  if (__sig.length < 32 || __sig.length > 128)  return false

  const __ts = parseInt(__ts_str, 10)
  if (!Number.isFinite(__ts))                   return false
  if (Date.now() - __ts > __CSRF_TTL_MS)        return false
  if (__ts > Date.now() + 60_000)               return false              // - tolerate 60s clock skew - \\

  // - re-sign the same payload and constant-time compare with the inbound signature. Web Crypto    - \\
  // - doesn't expose timingSafeEqual but the strings are fixed-length (HMAC output is 32 bytes      - \\
  // - → ~43 chars base64url), so a byte-wise XOR-accumulate comparison is constant-time per byte.    - \\
  try {
    const __key       = await __derive_csrf_key()
    const __expected_buf = await crypto.subtle.sign('HMAC', __key, new TextEncoder().encode(`csrf-v1:${user_id}:${__ts}`))
    const __expected  = __b64url(__expected_buf)
    if (__expected.length !== __sig.length) return false
    let __diff = 0
    for (let __i = 0; __i < __expected.length; __i++) {
      __diff |= __expected.charCodeAt(__i) ^ __sig.charCodeAt(__i)
    }
    return __diff === 0
  } catch {
    return false
  }

}

// - response-header name. browser exposes lowercased; case doesn't matter on HTTP/2 either way. - \\
export const __CSRF_HEADER_NAME = 'X-CSRF-Token'
