// - server-side AES-256-GCM transport for the reward public API. mirrors lib/reward_wire.ts on the - \\
// - client. used by every handler under /api/v3/r/[slug]/* (and the /o/s oauth-start endpoint)     - \\
// - to decrypt incoming bodies + encrypt outgoing responses.                                        - \\
// -                                                                                                  - \\
// - threat model:                                                                                     - \\
// -   - bypassers scraping the network tab learn nothing useful: every request body and response       - \\
// -     body is ciphertext + IV. the only plaintext field is the opaque session_token (just an id).    - \\
// -   - bypassers reading the JS bundle can still extract the session_key, so this is friction not     - \\
// -     bulletproof crypto. goal: break drive-by bots, raise the bar for handcrafted bypassers.        - \\
// -                                                                                                    - \\
// - design:                                                                                             - \\
// -   - per page-load session: /b hands the client a random 32-hex `session_token` + the 32-byte        - \\
// -     `session_key` (both wrapped inside the existing bootstrap envelope, so they cross the wire      - \\
// -     under AES-GCM already).                                                                          - \\
// -   - server stores nothing: every subsequent request carries `st=<session_token>` plaintext, and      - \\
// -     the server stateless-derives `session_key = HMAC-SHA256(BOOTSTRAP_SECRET, 'rwd-v1:' + token)`.   - \\
// -   - per-request fresh 12-byte IV via @noble/ciphers/webcrypto randomBytes.                            - \\
// -   - AAD = endpoint tag string ('rwd-i-v1', 'rwd-s-v1', ...). binds the ciphertext to one endpoint    - \\
// -     so a captured /i envelope cannot be replayed as a /f envelope.                                    - \\

import { gcm }                              from '@noble/ciphers/aes.js'
import { randomBytes }                       from '@noble/ciphers/webcrypto.js'
import { createHmac }                        from 'node:crypto'
import { NextRequest, NextResponse }         from 'next/server'
import * as env                              from '@/lib/env'
import * as models                           from '@/models'

// !!! KEY DERIVATION !!! \\

/**
 * @description generate a fresh opaque session token. 32-byte random → 64-char lowercase hex.
 *   carried plaintext on every subsequent request as `st=...`; on its own it proves nothing —
 *   the AES key is HMAC-derived from it server-side using BOOTSTRAP_SECRET.
 * @returns {string} 64-char hex
 */
export function gen_session_token(): string {

  const bytes = randomBytes(32)
  let out = ''
  for (let i = 0; i < bytes.length; i++) out += bytes[i].toString(16).padStart(2, '0')
  return out

}

/**
 * @description derive the per-session AES-256 key from an opaque session_token. stateless on the
 *   server — no DB / cache lookup. client receives the same key bytes inside the encrypted /b
 *   response on bootstrap so the two sides never disagree.
 * @param {string} session_token  64-char hex from gen_session_token
 * @returns {Uint8Array}           32-byte AES-256 key
 */
export function derive_session_key(session_token: string): Uint8Array {

  const secret = env.req_secret_strict('BOOTSTRAP_SECRET', 'lua-aegis-dev-bootstrap')
  const h      = createHmac('sha256', secret).update('rwd-v1:' + session_token).digest()
  return new Uint8Array(h.buffer, h.byteOffset, h.byteLength)

}

// !!! BASE64URL !!! \\

/**
 * @description base64url-encode a 32-byte AES key for shipping inside the encrypted bootstrap
 *   payload. exposed so the bootstrap controller doesn't need its own b64 helper.
 * @param {Uint8Array} key  32 bytes
 * @returns {string}
 */
export function session_key_to_b64u(key: Uint8Array): string {
  return __b64u_encode(key)
}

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

// !!! AES-GCM ENVELOPE !!! \\

export interface wire_envelope {
  b: string                                    // - base64url(ciphertext+tag) - \\
  n: string                                    // - base64url(12-byte IV)     - \\
}

/**
 * @description encrypt a JSON-serializable value into a wire envelope. AAD binds the ciphertext to
 *   a specific endpoint tag so envelopes are not interchangeable across routes.
 * @param {unknown}    plain         JSON-serializable payload
 * @param {Uint8Array} session_key   32-byte AES-256 key from derive_session_key
 * @param {string}     endpoint_tag  e.g. 'rwd-i-v1' for the /i endpoint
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
 * @description decrypt a wire envelope. throws on tampering (GCM tag verify failure) or wrong AAD.
 * @param {wire_envelope} env_obj
 * @param {Uint8Array}    session_key
 * @param {string}        endpoint_tag  MUST match the encrypt-side tag
 * @returns {T}
 */
export function decrypt_payload<T = unknown>(env_obj: wire_envelope, session_key: Uint8Array, endpoint_tag: string): T {

  const iv  = __b64u_decode(env_obj.n)
  const ct  = __b64u_decode(env_obj.b)
  const aad = new TextEncoder().encode(endpoint_tag)
  const pt  = gcm(session_key, iv, aad).decrypt(ct)
  return JSON.parse(new TextDecoder().decode(pt)) as T

}

// !!! REQUEST / RESPONSE HELPERS !!! \\

interface decrypted_ok<T> {
  ok            : true
  body          : T
  session_token : string
  session_key   : Uint8Array
}
interface decrypted_err {
  ok : false
  err: NextResponse
}

/**
 * @description build an api_response envelope where the `error` and `code` values are AES-GCM
 *   encrypted under the server-only cookie_key. shape stays `{ success:false, error, code, requestid }`
 *   so middleware / log parsers that expect the envelope keep working, but the human-readable strings
 *   in the values are replaced with opaque base64url blobs. clients don't decrypt these — HTTP status
 *   (4xx) is enough to signal "something went wrong"; the encrypted strings exist for server-log
 *   triage only.
 * @param {string} error
 * @param {string} code
 * @returns {object}
 */
export function encrypted_err_response(error: string, code: string) {
  return {
    success  : false,
    error    : cookie_encrypt(error),
    code     : cookie_encrypt(code),
    requestid: crypto.randomUUID(),
  }
}

// - generic "we can't tell you why" failure envelope. matches the bootstrap path's silent-fail UX  - \\
// - so probers can't distinguish "missing st" from "decrypt failed" from "wrong AAD". the error +   - \\
// - code values are AES-GCM encrypted so even a curious DevTools observer sees only opaque base64.    - \\
function __bad_request(): NextResponse {
  return NextResponse.json(encrypted_err_response('Bad request', 'BAD_REQUEST'), { status: 400 })
}

/**
 * @description decrypt an incoming reward request. reads `st` (session token), `b` (ciphertext),
 *   `n` (IV) from the POST JSON body OR the GET query string. returns either { ok: true, body, ... }
 *   or { ok: false, err: <generic 400 response> }. callers should `if (!r.ok) return r.err`.
 *
 *   request shapes accepted:
 *     - POST: { st, b, n }            (b + n optional for bodyless POST)
 *     - GET : ?st=...&b=...&n=...     (b + n optional for bodyless GET like /k)
 *
 *   when `b` and `n` are absent on a bodyless request, body is returned as an empty object `{}`.
 *
 * @param {NextRequest} req
 * @param {string}      endpoint_tag  e.g. 'rwd-i-v1' for /i
 * @returns {Promise<decrypted_ok<T> | decrypted_err>}
 */
export async function read_encrypted_request<T = Record<string, unknown>>(
  req         : NextRequest,
  endpoint_tag: string,
): Promise<decrypted_ok<T> | decrypted_err> {

  // - field names rotate daily. read tolerantly (today / yesterday / tomorrow) so a request that    - \\
  // - crosses 00:00 UTC or carries a skewed client clock still resolves; encode below stays today.  - \\
  let st: string | null = null
  let b : string | null = null
  let n : string | null = null

  if (req.method === 'POST') {
    try {
      const raw = await req.json() as Record<string, unknown>
      const r_st = __read_daily_field(nm => raw[nm], 'st')
      const r_b  = __read_daily_field(nm => raw[nm], 'b')
      const r_n  = __read_daily_field(nm => raw[nm], 'n')
      st = typeof r_st === 'string' ? r_st : null
      b  = typeof r_b  === 'string' ? r_b  : null
      n  = typeof r_n  === 'string' ? r_n  : null
    } catch {
      return { ok: false, err: __bad_request() }
    }
  } else {
    st = __read_daily_field(nm => req.nextUrl.searchParams.get(nm), 'st')
    b  = __read_daily_field(nm => req.nextUrl.searchParams.get(nm), 'b')
    n  = __read_daily_field(nm => req.nextUrl.searchParams.get(nm), 'n')
  }

  // - basic shape check on session_token - \\
  if (!st || typeof st !== 'string' || st.length !== 64 || !/^[0-9a-f]+$/.test(st)) {
    return { ok: false, err: __bad_request() }
  }

  const session_key = derive_session_key(st)

  // - bodyless request: empty body is fine - \\
  if (!b && !n) {
    return { ok: true, body: {} as T, session_token: st, session_key }
  }

  // - partial body — shape error - \\
  if (!b || !n) return { ok: false, err: __bad_request() }

  let body: T
  try {
    body = decrypt_payload<T>({ b, n }, session_key, endpoint_tag)
  } catch {
    return { ok: false, err: __bad_request() }
  }

  return { ok: true, body, session_token: st, session_key }

}

/**
 * @description encrypt a response payload + return a NextResponse with the wire envelope as body.
 *   matches the request flow: response body shape is `{ b, n }` only. session_token is NOT echoed
 *   (client already has it). the inner payload is normally a models.ok_response / err_response
 *   envelope — that envelope's `success` / `error` / `code` fields are inside the ciphertext now,
 *   not on the wire.
 * @param {unknown}      payload
 * @param {Uint8Array}   session_key
 * @param {string}       endpoint_tag
 * @param {ResponseInit} init           optional status / headers
 * @returns {NextResponse}
 */
export function wrap_encrypted_response(
  payload     : unknown,
  session_key : Uint8Array,
  endpoint_tag: string,
  init       ?: ResponseInit,
): NextResponse {

  const wire = encrypt_payload(payload, session_key, endpoint_tag)
  // - emit using today's rotating field names so the wire never reveals fixed `b`/`n` markers. - \\
  return NextResponse.json({ [daily_name('b')]: wire.b, [daily_name('n')]: wire.n }, init)

}

// !!! ENDPOINT TAGS — single source of truth so client + server agree !!! \\
export const TAG_I   = 'rwd-i-v1'
export const TAG_S   = 'rwd-s-v1'
export const TAG_F   = 'rwd-f-v1'
export const TAG_K   = 'rwd-k-v1'
export const TAG_P   = 'rwd-p-v1'
export const TAG_O_S = 'rwd-o-s-v1'
export const TAG_M   = 'rwd-m-v1'

// !!! DAILY-ROTATING FIELD NAMES !!! \\
// - every JSON field name on the reward wire format rotates every UTC day. instead of fixed names    - \\
// - like `st` / `b` / `n` / `d` that a scraper recognises forever, each request/response uses a       - \\
// - 12-char base64url name derived from HMAC(__FIELD_PEPPER, "rwd-field-<slot>-<UTC-YYYY-MM-DD>").     - \\
// -                                                                                                     - \\
// - the pepper is hardcoded on both sides (client mirror in lib/reward_wire.ts must keep the same       - \\
// - bytes). this is friction crypto: an attacker reading the JS bundle extracts the pepper, but a       - \\
// - casual scraper / saved curl command breaks at the next UTC midnight.                                 - \\

const __FIELD_PEPPER = new Uint8Array([
  0x7E, 0x91, 0x4B, 0xC2, 0xAD, 0x36, 0x6F, 0xA5,
  0x18, 0x84, 0xD7, 0x21, 0x66, 0xFB, 0x09, 0x3C,
])

function __utc_day(offset_days = 0): string {
  const d = new Date()
  if (offset_days !== 0) d.setUTCDate(d.getUTCDate() + offset_days)
  return d.toISOString().slice(0, 10)
}

function __field_name_for_day(slot: 'st' | 'b' | 'n' | 'd', day: string): string {
  const buf = Buffer.from(__FIELD_PEPPER)
  const h   = createHmac('sha256', buf).update('rwd-field-' + slot + '-' + day).digest()
  return __b64u_encode(new Uint8Array(h.buffer, h.byteOffset, 9))
}

/**
 * @description derive today's 12-char base64url field name for a given slot. server + client must
 *   share the pepper so they compute the same name. slots:
 *     - 'st' — session_token field in request bodies / query
 *     - 'b'  — ciphertext field
 *     - 'n'  — IV field
 *     - 'd'  — bootstrap blob field (only on /b response)
 * @param {string} slot
 * @returns {string} 12-char base64url
 */
export function daily_name(slot: 'st' | 'b' | 'n' | 'd'): string {
  return __field_name_for_day(slot, __utc_day())
}

/**
 * @description read a rotating field tolerantly across ±1 UTC day. the client (browser clock) and
 *   the server (node clock) compute the UTC day independently, so a request crossing 00:00 UTC — or
 *   a client with a skewed clock — would otherwise look up a different day's name and hard-fail
 *   (400 / "Unable to issue key"). ENCODE always uses today; DECODE tries today, then yesterday,
 *   then tomorrow, so a ±1-day skew is absorbed. only the JSON envelope key NAMES rotate (the AES
 *   key + AAD do not), so the tolerance costs nothing security-wise. happy path (same day) matches
 *   on the first lookup → behaviour is unchanged for the common case.
 * @param {(name: string) => T} get   field getter (obj[name] for POST bodies, searchParams.get for GET)
 * @param {'st'|'b'|'n'|'d'}    slot
 * @returns {T} the value under whichever day's name is present (nullish if none of the three)
 */
function __read_daily_field<T>(get: (name: string) => T, slot: 'st' | 'b' | 'n' | 'd'): T {
  return get(__field_name_for_day(slot, __utc_day()))
      ?? get(__field_name_for_day(slot, __utc_day(-1)))
      ?? get(__field_name_for_day(slot, __utc_day(1)))
}

// !!! COOKIE VALUE ENCRYPTION !!! \\
// - HttpOnly cookies set by the reward flow (fingerprint payload, session id, click_token) are    - \\
// - still visible in DevTools → Application. plaintext fingerprint JSON or click_token leaks      - \\
// - exactly the data we're trying to hide from network-tab observers. encrypt the values with a   - \\
// - server-only key derived from BOOTSTRAP_SECRET so even Application-tab readers see opaque       - \\
// - base64. wire format: `base64url(IV(12) || ciphertext+tag)`.                                     - \\

function __cookie_key(): Uint8Array {

  const secret = env.req_secret_strict('BOOTSTRAP_SECRET', 'lua-aegis-dev-bootstrap')
  const h      = createHmac('sha256', secret).update('rwd-cookie-v1').digest()
  return new Uint8Array(h.buffer, h.byteOffset, h.byteLength)

}

/**
 * @description encrypt a JSON-serialisable cookie value. caller writes the result via
 *   `out.cookies.set(name, cookie_encrypt(value), ...)` and reads back via cookie_decrypt.
 * @param {unknown} value
 * @returns {string}
 */
export function cookie_encrypt(value: unknown): string {

  const iv  = randomBytes(12)
  const pt  = new TextEncoder().encode(typeof value === 'string' ? value : JSON.stringify(value))
  const ct  = gcm(__cookie_key(), iv).encrypt(pt)
  const out = new Uint8Array(iv.length + ct.length)
  out.set(iv, 0)
  out.set(ct, iv.length)
  return __b64u_encode(out)

}

/**
 * @description decrypt a cookie value previously written by cookie_encrypt. returns null on any
 *   failure so callers can fall back to "cookie missing" semantics rather than crashing.
 * @param {string} blob_b64
 * @returns {string | null}  the raw plaintext string (caller JSON.parse if needed)
 */
export function cookie_decrypt(blob_b64: string): string | null {

  try {
    const buf = __b64u_decode(blob_b64)
    if (buf.length < 12 + 16) return null
    const iv = buf.slice(0, 12)
    const ct = buf.slice(12)
    const pt = gcm(__cookie_key(), iv).decrypt(ct)
    return new TextDecoder().decode(pt)
  } catch { return null }

}
