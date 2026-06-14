import { NextResponse }                from 'next/server'
import { createHmac }                  from 'node:crypto'
import * as ak1                        from '@core/crypto/ak1'
import * as envelope                   from '@core/crypto/envelope'
import { consume_nonce,
         type nonce_scope }            from '@core/security/nonce_store'

// - shared E2E wrapping for the Pet Finder endpoints. mirrors the v9 init handshake (AK1 frame +    - \\
// - HMAC envelope) so the wire stays opaque, tamper-evident, and replay-protected. the difference   - \\
// - from v9: the hub that calls these is the user's OWN script (NOT the obfuscated loader) and `k`   - \\
// - rides in the URL in the clear — so the key material can only come from `k` + a baked pepper      - \\
// - constant that also lives in the client funcs. honest scope:                                       - \\
// -   ✅ blocks passive scrapers, log/CDN leakage, naive replay (nonce+ts), forge-without-`k`.        - \\
// -   ⚠️ does NOT stop a MITM who can read `k` — same blast radius as any valid key holder, which is   - \\
// -      inherent to a self-report system. the real gate is: valid `k` + rate-limit + nonce + clamps. - \\

// - NOT A SECRET. the pepper is extractable from the distributed hub script; it only raises the bar  - \\
// - above "knows `k` + knows the algorithm". keep this byte-identical to the client aegis funcs.      - \\
const __PF_PEPPER = 'lua-aegis::pet_finder::e2e::v1'

// - nonce TTL must exceed the envelope ±60s freshness window so a replay inside that window is still - \\
// - caught by the nonce store. 120s matches the server-record TTL.                                   - \\
export const __pf_nonce_ttl_s = 120

// - belt-and-suspenders cache kill. middleware already stamps no-store on /api/v1/pet_finder/*, but  - \\
// - a write-on-GET must NEVER be cached by a CF page/origin rule misconfig.                           - \\
const __pf_no_cache = {
  'Cache-Control'                : 'no-store, private',
  'CDN-Cache-Control'            : 'no-store',
  'Cloudflare-CDN-Cache-Control' : 'no-store',
} as const

export interface pf_open_ok<T> {
  ok  : true
  body: T
}

export interface pf_open_err {
  ok    : false
  reason: 'ak1' | 'envelope' | 'replay'
}

export type pf_open_result<T> = pf_open_ok<T> | pf_open_err

/**
 * @description derive the AK1 key + envelope HMAC key from the caller's script_key + pepper. both
 *   are computed identically on the client (aegis_seal/aegis_open) so the seal round-trips. env_key
 *   is full 64-char hex (hex-decoded to 32 raw bytes by the HMAC layer); ak1_key is a 32-char hex
 *   string used as raw ASCII bytes by the AK1 cipher.
 * @param {string} k - caller script_key (the `k` query param)
 * @returns {{ ak1_key: string; env_key: string }}
 */
export function pf_derive_keys(k: string): { ak1_key: string; env_key: string } {

  const ak1_key = createHmac('sha256', __PF_PEPPER).update(`pf:ak1:${k}`).digest('hex').slice(0, 32)
  const env_key = createHmac('sha256', __PF_PEPPER).update(`pf:env:${k}`).digest('hex')
  return { ak1_key, env_key }

}

/**
 * @description AK1-decrypt the `d` param, verify the HMAC envelope (sig + ts freshness), and consume
 *   the single-use nonce in its scope. returns the inner body or a tagged failure. never throws.
 * @param {string}      d     - sealed `d` query param (AK1 wire string)
 * @param {string}      k     - caller script_key
 * @param {nonce_scope} scope - 'pf_sync' | 'pf_get'
 * @returns {Promise<pf_open_result<T>>}
 */
export async function pf_open<T = unknown>(
  d    : string,
  k    : string,
  scope: nonce_scope,
): Promise<pf_open_result<T>> {

  const { ak1_key, env_key } = pf_derive_keys(k)

  const __plain = ak1.ak1_decrypt(d, ak1_key)
  if (__plain === null) return { ok: false, reason: 'ak1' }

  const __opened = envelope.open_v9<T>(__plain, env_key)
  if (!__opened.ok) return { ok: false, reason: 'envelope' }

  const __consumed = await consume_nonce(__opened.n, scope, __pf_nonce_ttl_s, 1)
  if (!__consumed) return { ok: false, reason: 'replay' }

  return { ok: true, body: __opened.body }

}

/**
 * @description seal a response body in the HMAC envelope and AK1-encrypt it with the caller's
 *   k-derived keys — the exact inverse of the client's aegis_open. used for BOTH success and failure
 *   payloads so the wire shape is uniform and opaque.
 * @param {unknown} body - JSON-serializable inner payload (e.g. { ok: true } or { servers: [] })
 * @param {string}  k    - caller script_key
 * @returns {string} sealed wire string for the response body
 */
export function pf_seal(body: unknown, k: string): string {

  const { ak1_key, env_key } = pf_derive_keys(k)
  return ak1.ak1_encrypt(envelope.seal_v9(body, env_key), ak1_key)

}

/**
 * @description build the NextResponse for a sealed pet-finder reply. always HTTP 200 (the inner
 *   sealed body carries success/failure) so the hub can decode the body regardless of outcome —
 *   a non-2xx would make HttpService:HttpGet throw before the client could read it.
 * @param {string} sealed - output of pf_seal
 * @returns {NextResponse}
 */
export function pf_response(sealed: string): NextResponse {

  return new NextResponse(sealed, {
    status : 200,
    headers: { ...__pf_no_cache, 'Content-Type': 'text/plain; charset=utf-8' },
  })

}
