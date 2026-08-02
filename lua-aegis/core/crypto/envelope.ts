import { createHmac, timingSafeEqual, randomBytes } from 'crypto'

// - v9 signed envelope — sits INSIDE the AK1 frame on the wire to give us proper authenticated  - \\
// - integrity (HMAC-SHA256) instead of AK1's 16-bit checksum which is trivially forgeable.       - \\
// -                                                                                               - \\
// - envelope JSON shape (after AK1 decryption):                                                    - \\
// -   { "b": "<raw body json string>", "ts": <unix s>, "n": "<32 hex nonce>", "sig": "<hex>" }     - \\
// -                                                                                                 - \\
// - sig = HMAC-SHA256(envelope_key, `${b}|${ts}|${n}`)                                              - \\
// -                                                                                                 - \\
// - envelope_key is derived per-(direction, context) from the long-lived BOOTSTRAP_SECRET so:        - \\
// -   1. server→client and client→server use DIFFERENT keys (replay/reflection defense)              - \\
// -   2. /init pre-session uses a key derived from user_key (server doesn't know session_id yet)     - \\
// -   3. /start, /heartbeat use a key derived from session_id                                         - \\
// - producer JSON-stringifies the body ONCE; consumer keeps that exact string for HMAC verification, - \\
// - then JSON.parses AFTER signature passes — so key-order non-determinism in JSON.stringify never    - \\
// - breaks the signature.                                                                              - \\

// !!! TYPES !!! \\

// - two namespaces: 'init' for the pre-session handshake (key context = user_key), 'session' for - \\
// - everything after /init returns a session_id (key context = session_id). cross-endpoint replay - \\
// - is prevented by nonce_store scope ('init' | 'start' | 'heartbeat' | 'preload') consumed atomically  - \\
// - in the DB, so we don't also need separate s2c/c2s keys — same key both directions per scope.    - \\
export type envelope_dir = 'init' | 'session'

export interface envelope_v9 {
  b  : string
  ts : number
  n  : string
  sig: string
}

export interface envelope_open_ok<T> {
  ok  : true
  body: T
  ts  : number
  n   : string
}

export interface envelope_open_err {
  ok    : false
  reason: 'parse' | 'shape' | 'sig' | 'stale' | 'future'
  skew_s?: number
}

export type envelope_open_result<T> = envelope_open_ok<T> | envelope_open_err

// - default freshness window: ±60s. matches the existing __auth_ts_tolerance_s used by v8.        - \\
// - tighter than v8's "no nonce" model because the (n, ts) tuple is the only replay defense if the - \\
// - controller doesn't also call nonce_store.consume.                                              - \\
export const __envelope_ts_tolerance_s = 60

// !!! KEY DERIVATION !!! \\

/**
 * @description derive an envelope HMAC key from the long-lived secret. namespace tag separates
 *   pre-session ('init', context = user_key) from post-session ('session', context = session_id)
 *   so a captured init envelope cannot be replayed as a session envelope (different keys).
 *   the derived key is shared across both directions within a scope; cross-endpoint replay is
 *   prevented separately by nonce_store scope buckets ('init'|'start'|'heartbeat'|'preload').
 * @param {string} secret - long-lived BOOTSTRAP_SECRET
 * @param {string} context - user_key (when dir='init') or session_id (when dir='session')
 * @param {envelope_dir} dir - namespace tag
 * @returns {string} 64-char lowercase hex key for HMAC-SHA256
 */
export function derive_envelope_key(secret: string, context: string, dir: envelope_dir): string {

  return createHmac('sha256', secret).update(`${dir}:${context}`).digest('hex')

}

// !!! SEAL / OPEN !!! \\

/**
 * @description JSON-serialize body, sign with HMAC, return envelope JSON string. caller wraps the
 *   returned string in an AK1 frame for transport (the AK1 frame still happens — envelope is the
 *   AK1 PLAINTEXT). nonce is fresh random; caller does NOT pass one in (forces uniqueness).
 * @param {unknown} body - any JSON-serializable payload
 * @param {string} key - hex envelope key from derive_envelope_key
 * @returns {string} JSON string of { b, ts, n, sig }
 */
export function seal_v9(body: unknown, key: string): string {

  const __body_str = JSON.stringify(body)
  const __ts       = Math.floor(Date.now() / 1000)
  const __nonce    = randomBytes(16).toString('hex')
  const __sig      = __compute_sig(__body_str, __ts, __nonce, key)

  const __env: envelope_v9 = { b: __body_str, ts: __ts, n: __nonce, sig: __sig }
  return JSON.stringify(__env)

}

/**
 * @description verify envelope signature + freshness, then JSON.parse body. returns a tagged result
 *   so callers can distinguish replay (ok=false, reason='stale') from forgery (reason='sig').
 *   nonce uniqueness is NOT checked here — caller calls nonce_store.consume(__n, scope) AFTER this
 *   passes (callers may want to skip the DB hit on signature failures).
 * @param {string} envelope_str - JSON string of { b, ts, n, sig }
 * @param {string} key - hex envelope key from derive_envelope_key
 * @param {{ tolerance_s?: number }} [opts]
 * @returns {envelope_open_result<T>}
 */
export function open_v9<T = unknown>(

  envelope_str: string,
  key         : string,
  opts       ?: { tolerance_s?: number },

): envelope_open_result<T> {

  let __raw: unknown
  try { __raw = JSON.parse(envelope_str) }
  catch { return { ok: false, reason: 'parse' } }

  if (!__raw || typeof __raw !== 'object') return { ok: false, reason: 'shape' }
  const __env = __raw as Record<string, unknown>
  if (typeof __env.b   !== 'string') return { ok: false, reason: 'shape' }
  if (typeof __env.ts  !== 'number') return { ok: false, reason: 'shape' }
  if (typeof __env.n   !== 'string') return { ok: false, reason: 'shape' }
  if (typeof __env.sig !== 'string') return { ok: false, reason: 'shape' }

  const __expected = __compute_sig(__env.b, __env.ts, __env.n, key)
  if (!__constant_time_hex_eq(__env.sig, __expected)) {
    return { ok: false, reason: 'sig' }
  }

  const __now       = Math.floor(Date.now() / 1000)
  const __tolerance = opts?.tolerance_s ?? __envelope_ts_tolerance_s
  const __skew_s    = Math.max(-86_400, Math.min(86_400, __env.ts - __now))
  if (__env.ts > __now + __tolerance) return { ok: false, reason: 'future', skew_s: __skew_s }
  if (__env.ts < __now - __tolerance) return { ok: false, reason: 'stale',  skew_s: __skew_s }

  let __body: T
  try { __body = JSON.parse(__env.b) as T }
  catch { return { ok: false, reason: 'parse' } }

  return { ok: true, body: __body, ts: __env.ts, n: __env.n }

}

// !!! INTERNALS !!! \\

/**
 * @description canonical signing string is `${b}|${ts}|${n}` — a single byte sequence the loader
 *   builds the same way. the pipe is a domain-separation byte that JSON cannot contain at the
 *   structural level (only inside string values, which b/n already encode safely).
 *   KEY-AS-BYTES: hex-encoded keys must be Buffer.from(key, 'hex') before HMAC so the 32-byte raw
 *   key material is used (not the 64 ASCII bytes of the hex representation). matches the loader's
 *   hmac_sha256.hex which hex-decodes any 64-char hex-shaped key argument.
 * @returns {string} hex HMAC-SHA256
 */
function __compute_sig(body_str: string, ts: number, nonce: string, key: string): string {

  const __key_buf = (key.length === 64 && /^[0-9a-fA-F]+$/.test(key))
    ? Buffer.from(key, 'hex')
    : Buffer.from(key, 'utf8')
  return createHmac('sha256', __key_buf).update(`${body_str}|${ts}|${nonce}`).digest('hex')

}

/**
 * @description keyed HMAC-SHA256 → hex over an arbitrary message, with the SAME key handling as the v9
 *   envelope + the loader's hmac_sha256.hex (a 64-char hex-shaped key is hex-decoded to 32 raw bytes;
 *   otherwise raw utf8). used to authenticate side-channel blobs (the format-2 reblob + weave key)
 *   whose integrity HMAC rides inside the already-authenticated /start envelope, since AK1's own
 *   16-bit checksum is unkeyed and forgeable.
 * @param {string} key - hex-shaped (64-char) or raw key
 * @param {string} msg - message bytes to authenticate
 * @returns {string} hex HMAC-SHA256, byte-identical to the loader's hmac_sha256.hex(key, msg)
 */
export function hmac_hex(key: string, msg: string): string {

  const __key_buf = (key.length === 64 && /^[0-9a-fA-F]+$/.test(key))
    ? Buffer.from(key, 'hex')
    : Buffer.from(key, 'utf8')
  return createHmac('sha256', __key_buf).update(msg).digest('hex')

}

/**
 * @description constant-time hex string comparison. timingSafeEqual throws on length mismatch so we
 *   length-check first (length leak on hex strings is not meaningful — both are SHA-256 output).
 * @returns {boolean}
 */
function __constant_time_hex_eq(a: string, b: string): boolean {

  if (a.length !== b.length) return false
  try {
    return timingSafeEqual(Buffer.from(a, 'hex'), Buffer.from(b, 'hex'))
  } catch {
    return false
  }

}
