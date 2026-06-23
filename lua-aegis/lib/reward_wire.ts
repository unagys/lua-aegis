// - client-side AES-256-GCM transport for the reward public API. mirror of                       - \\
// - core/integrations/rewards/wire_crypto.ts on the server side.                                   - \\
// -                                                                                                 - \\
// - the client does NOT derive the session_key itself — that would require shipping the master      - \\
// - BOOTSTRAP_SECRET to the browser. instead, the /b (bootstrap) response carries `session_token`   - \\
// - + `session_key_b64` inside its existing AES-GCM envelope. client extracts both, stores them in  - \\
// - closure scope (never localStorage), and uses `session_key` for every subsequent request.        - \\
// -                                                                                                  - \\
// - per-request fresh 12-byte IV via @noble/ciphers/webcrypto randomBytes. AAD bound to the          - \\
// - endpoint tag matches the server side; a captured /i envelope can't be replayed as /f.            - \\

import { gcm }        from '@noble/ciphers/aes.js'
import { randomBytes } from '@noble/ciphers/webcrypto.js'
import { sha256 }      from '@noble/hashes/sha2.js'
import { hmac }        from '@noble/hashes/hmac.js'

// !!! BASE64URL !!! \\

function __b64u_encode(bytes: Uint8Array): string {

  let bin = ''
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i])
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')

}

function __b64u_decode(s: string): Uint8Array {

  const std = s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)
  const bin = atob(std)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out

}

/**
 * @description decode a base64url-encoded 32-byte AES key. matches the server's `session_key_b64`
 *   field shipped inside the /b bootstrap envelope.
 * @param {string} b64u_key
 * @returns {Uint8Array}
 */
export function decode_session_key(b64u_key: string): Uint8Array {
  const bytes = __b64u_decode(b64u_key)
  if (bytes.length !== 32) throw new Error('invalid session key length')
  return bytes
}

// !!! AES-GCM ENVELOPE !!! \\

export interface wire_envelope {
  b: string                                    // - base64url(ciphertext+tag) - \\
  n: string                                    // - base64url(12-byte IV)     - \\
}

/**
 * @description encrypt a JSON-serializable value into a wire envelope. AAD binds the ciphertext
 *   to a specific endpoint tag so envelopes are not interchangeable across routes.
 * @param {unknown}    plain         JSON-serializable payload
 * @param {Uint8Array} session_key
 * @param {string}     endpoint_tag  e.g. 'rwd-i-v1' for /i
 * @returns {wire_envelope}
 */
export function encrypt_payload(plain: unknown, session_key: Uint8Array, endpoint_tag: string): wire_envelope {

  const iv  = randomBytes(12)
  const pt  = new TextEncoder().encode(JSON.stringify(plain))
  const aad = new TextEncoder().encode(endpoint_tag)
  const ct  = gcm(session_key, iv, aad).encrypt(pt)
  return { b: __b64u_encode(ct), n: __b64u_encode(iv) }

}

/**
 * @description decrypt a wire envelope sent by the server. throws on tampering / wrong AAD.
 * @param {wire_envelope} env_obj
 * @param {Uint8Array}    session_key
 * @param {string}        endpoint_tag
 * @returns {T}
 */
export function decrypt_payload<T = unknown>(env_obj: wire_envelope, session_key: Uint8Array, endpoint_tag: string): T {

  const iv  = __b64u_decode(env_obj.n)
  const ct  = __b64u_decode(env_obj.b)
  const aad = new TextEncoder().encode(endpoint_tag)
  const pt  = gcm(session_key, iv, aad).decrypt(ct)
  return JSON.parse(new TextDecoder().decode(pt)) as T

}

// !!! FETCH WRAPPER !!! \\

interface session_ctx {
  session_token: string
  session_key  : Uint8Array
}

/**
 * @description high-level helper. POSTs `{ st, b, n }` (or GETs `?st=&b=&n=`), parses `{ b, n }`
 *   response, decrypts, returns the inner payload typed as `R`. throws on network / decrypt /
 *   shape errors so callers can `try { ... } catch { ... }` once for everything.
 * @param {string}      url           target URL (already has slug etc baked in)
 * @param {'GET'|'POST'} method
 * @param {session_ctx} ctx           session_token + session_key from /b
 * @param {string}      endpoint_tag  must match the server's tag for this endpoint
 * @param {unknown}     body          payload to encrypt; pass {} for bodyless GET
 * @returns {Promise<R>}              decrypted server response payload
 */
export async function reward_request<R = unknown>(
  url         : string,
  method      : 'GET' | 'POST',
  ctx         : session_ctx,
  endpoint_tag: string,
  body        : unknown = {},
): Promise<R> {

  const has_body = body !== null && body !== undefined && !(typeof body === 'object' && Object.keys(body as object).length === 0)

  // - today's rotating field names. server expects requests keyed on the same UTC-derived names. - \\
  const f_st = daily_name('st')
  const f_b  = daily_name('b')
  const f_n  = daily_name('n')

  let target = url
  const init: RequestInit = {
    method,
    credentials: 'same-origin',
    // - 15s timeout so a stalled origin (e.g. mid web-app restart) surfaces a recoverable error    - \\
    // - instead of an indefinitely-hung spinner. callers already try/catch the throw.              - \\
    signal: AbortSignal.timeout(15000),
  }

  if (method === 'POST') {
    const env: Record<string, string> = { [f_st]: ctx.session_token }
    if (has_body) {
      const wire = encrypt_payload(body, ctx.session_key, endpoint_tag)
      env[f_b] = wire.b
      env[f_n] = wire.n
    }
    init.headers = { 'content-type': 'application/json' }
    init.body    = JSON.stringify(env)
  } else {
    const u = new URL(target, typeof window !== 'undefined' ? window.location.origin : 'http://localhost')
    u.searchParams.set(f_st, ctx.session_token)
    if (has_body) {
      const wire = encrypt_payload(body, ctx.session_key, endpoint_tag)
      u.searchParams.set(f_b, wire.b)
      u.searchParams.set(f_n, wire.n)
    }
    target = u.pathname + u.search
  }

  const res = await fetch(target, init)
  const raw = await res.json() as Record<string, string>
  // - decode tolerantly: the server may have encoded the response under a different UTC day than - \\
  // - this browser computes (flow crossing 00:00 UTC / skewed clock). f_b/f_n above are today's. - \\
  const r_b = read_daily_field(raw, 'b')
  const r_n = read_daily_field(raw, 'n')
  if (typeof r_b !== 'string' || typeof r_n !== 'string') {
    throw new Error('malformed response envelope')
  }
  return decrypt_payload<R>({ b: r_b, n: r_n }, ctx.session_key, endpoint_tag)

}

// !!! ENDPOINT TAGS — must match server's wire_crypto.ts constants !!! \\
export const TAG_I   = 'rwd-i-v1'
export const TAG_S   = 'rwd-s-v1'
export const TAG_F   = 'rwd-f-v1'
export const TAG_K   = 'rwd-k-v1'
export const TAG_P   = 'rwd-p-v1'
export const TAG_O_S = 'rwd-o-s-v1'
export const TAG_M   = 'rwd-m-v1'

// !!! DAILY-ROTATING FIELD NAMES !!! \\
// - mirrors core/integrations/rewards/wire_crypto.ts. server + client compute the SAME 12-char  - \\
// - field names per UTC day. pepper bytes must match server. attacker reading the JS bundle can  - \\
// - extract them, but a saved scraper / curl recipe breaks every 24h.                             - \\

const __FIELD_PEPPER = new Uint8Array([
  0x7E, 0x91, 0x4B, 0xC2, 0xAD, 0x36, 0x6F, 0xA5,
  0x18, 0x84, 0xD7, 0x21, 0x66, 0xFB, 0x09, 0x3C,
])

function __utc_day(offset_days = 0): string {
  const d = new Date()
  if (offset_days !== 0) d.setUTCDate(d.getUTCDate() + offset_days)
  return d.toISOString().slice(0, 10)
}

function __b64u_encode_raw(bytes: Uint8Array): string {
  let bin = ''
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i])
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function __field_name_for_day(slot: 'st' | 'b' | 'n' | 'd', day: string): string {
  const msg = new TextEncoder().encode('rwd-field-' + slot + '-' + day)
  const h   = hmac(sha256, __FIELD_PEPPER, msg)
  return __b64u_encode_raw(h.slice(0, 9))
}

/**
 * @description derive today's 12-char base64url field name for a given slot. must match the server
 *   helper exactly. slots:
 *     - 'st' — session_token field name
 *     - 'b'  — ciphertext field name
 *     - 'n'  — IV field name
 *     - 'd'  — bootstrap blob field name (only used on /b response)
 * @param {'st'|'b'|'n'|'d'} slot
 * @returns {string} 12-char base64url
 */
export function daily_name(slot: 'st' | 'b' | 'n' | 'd'): string {
  return __field_name_for_day(slot, __utc_day())
}

/**
 * @description read a rotating response field tolerantly across ±1 UTC day. mirrors the server's
 *   wire_crypto.ts __read_daily_field. the server (node clock) may have encoded the response under a
 *   different UTC day than this client (browser clock) computes — a flow crossing 00:00 UTC or a
 *   skewed clock — so try today, then yesterday, then tomorrow. encode always stays today; only the
 *   decode tolerates, so the happy path (same day) matches on the first lookup and is unchanged.
 * @param {Record<string, string>} obj  parsed response envelope
 * @param {'st'|'b'|'n'|'d'}        slot
 * @returns {string | undefined}        value under whichever day's name is present
 */
export function read_daily_field(obj: Record<string, string>, slot: 'st' | 'b' | 'n' | 'd'): string | undefined {

  return obj[__field_name_for_day(slot, __utc_day())]
      ?? obj[__field_name_for_day(slot, __utc_day(-1))]
      ?? obj[__field_name_for_day(slot, __utc_day(1))]

}

// !!! LOCALSTORAGE ENCRYPTION !!! \\
// - friction crypto for the visitor's persisted reward keys list. anyone reading the JS bundle    - \\
// - extracts the key, so this is NOT secrecy against a determined attacker. it stops casual DOM   - \\
// - inspection / extensions / browser-history-page scraping from reading the issued script keys   - \\
// - in plaintext. matches the threat model of bootstrap_crypto's pepper.                           - \\

const __ls_seed_a = new Uint8Array([0x7A, 0x91, 0x4E, 0xB2, 0xCD, 0x36, 0x0F, 0xA5, 0x18, 0x84, 0xD7, 0x21, 0x66, 0xFB, 0x09, 0x3C])
const __ls_seed_b = new Uint8Array([0xE4, 0x55, 0x2B, 0xC0, 0x7D, 0x9E, 0x41, 0x86, 0xAA, 0x39, 0xF7, 0x1C, 0x52, 0xD8, 0x6B, 0x04])
const __ls_mix    = 0x4D

function __ls_key(): Uint8Array {

  const buf = new Uint8Array(48)
  for (let i = 0; i < 16; i++) buf[i]      = __ls_seed_a[i] ^ __ls_mix
  for (let i = 0; i < 16; i++) buf[16 + i] = __ls_seed_b[i] ^ (__ls_mix + 1)
  for (let i = 0; i < 16; i++) buf[32 + i] = __ls_seed_a[i] ^ __ls_seed_b[i]
  return sha256(buf)

}

/**
 * @description encrypt a JSON-serialisable value for localStorage persistence. output is a single
 *   opaque base64url string `IV(12) || ciphertext+tag`. caller stores under any key name.
 * @param {unknown} value
 * @returns {string}
 */
export function ls_encrypt(value: unknown): string {

  const iv  = randomBytes(12)
  const pt  = new TextEncoder().encode(JSON.stringify(value))
  const ct  = gcm(__ls_key(), iv).encrypt(pt)
  const out = new Uint8Array(iv.length + ct.length)
  out.set(iv, 0)
  out.set(ct, iv.length)
  let bin = ''
  for (let i = 0; i < out.length; i++) bin += String.fromCharCode(out[i])
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')

}

/**
 * @description decrypt a value previously produced by ls_encrypt. returns null on any failure
 *   (malformed input, tampered ciphertext, key rotation) so callers can fall back to an empty
 *   list rather than crashing.
 * @param {string} blob_b64
 * @returns {T | null}
 */
export function ls_decrypt<T = unknown>(blob_b64: string): T | null {

  try {
    const std = blob_b64.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((blob_b64.length + 3) % 4)
    const bin = atob(std)
    const buf = new Uint8Array(bin.length)
    for (let i = 0; i < bin.length; i++) buf[i] = bin.charCodeAt(i)
    if (buf.length < 12 + 16) return null
    const iv = buf.slice(0, 12)
    const ct = buf.slice(12)
    const pt = gcm(__ls_key(), iv).decrypt(ct)
    return JSON.parse(new TextDecoder().decode(pt)) as T
  } catch { return null }

}
