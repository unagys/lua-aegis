// - SDK request-signing hash (server side). DISTINCT from the loader's ak1 crypto — this is a       - \\
// - self-contained, executor-portable 128-bit digest used ONLY to sign /api/v3/keys/check requests   - \\
// - from the public SDK library, so a forged/replayed check is rejected. it is obscurity-grade (the   - \\
// - algorithm ships inside the obfuscated library), NOT a keyed MAC — the protected loader (ak1)      - \\
// - remains the real authority. the Lua mirror in core/loader/sdk_library.lua MUST stay identical.    - \\
// -                                                                                                    - \\
// - all ops are precision-safe (no large left-shift via multiply), so Lua doubles and JS doubles       - \\
// - produce the SAME result. verified against a Lua port in lib tests.                                  - \\

const __MASK = 4294967296 // 2^32

// - 32-bit left rotate without lossy big multiplies: (low (32-r) bits << r) | (high r bits). - \\
function __rotl(x: number, r: number): number {
  const lo = x % (2 ** (32 - r))
  const hi = Math.floor(x / (2 ** (32 - r)))
  return (lo * (2 ** r) + hi) % __MASK
}

// - bitwise XOR via per-bit accumulation (portable; no bit32 dependency). - \\
function __bxor(a: number, b: number): number {
  let r = 0, p = 1
  for (let i = 0; i < 32; i++) {
    if ((a % 2) !== (b % 2)) r += p
    a = Math.floor(a / 2); b = Math.floor(b / 2); p *= 2
  }
  return r
}

const __K = [0x85ebca6b, 0xc2b2ae35, 0x27d4eb2f, 0x165667b1]

/**
 * @description custom 128-bit digest → 32-char lowercase hex. matches the Lua `__hash` in the SDK lib.
 * @param {string} s
 * @returns {string} 32 hex chars
 */
export function sdk_hash(s: string): string {

  const h = [0x9e3779b1, 0x7f4a7c15, 0x2545f491, 0xc2b2ae35]
  const n = s.length

  const chunks = Math.max(1, Math.ceil(n / 4))
  for (let c = 0; c < chunks; c++) {
    const i  = c * 4
    const b0 = i     < n ? s.charCodeAt(i)     & 0xff : 0
    const b1 = i + 1 < n ? s.charCodeAt(i + 1) & 0xff : 0
    const b2 = i + 2 < n ? s.charCodeAt(i + 2) & 0xff : 0
    const b3 = i + 3 < n ? s.charCodeAt(i + 3) & 0xff : 0
    const w  = (b0 + b1 * 256 + b2 * 65536 + b3 * 16777216) % __MASK
    const idx = c % 4

    let a = (h[idx] + w) % __MASK
    a = (a + __K[idx]) % __MASK
    a = __rotl(a, 13)
    a = (a * 5 + 0x165667b1) % __MASK
    a = __rotl(a, 17)
    h[idx] = a

    const j = (idx + 1) % 4
    h[j] = __bxor(h[j], __rotl(a, 11))
  }

  h[0] = __bxor(h[0], n % __MASK)
  for (let r = 0; r < 4; r++) {
    for (let j = 0; j < 4; j++) {
      let a = h[j]
      a = __bxor(a, __rotl(h[(j + 1) % 4], 7))
      a = (a + __K[(j + r) % 4]) % __MASK
      a = __rotl(a, 13)
      a = (a * 5) % __MASK
      h[j] = a
    }
  }

  return h.map(x => Math.floor(x).toString(16).padStart(8, '0')).join('')

}

/**
 * @description verify a client signature: |server_now - client_now| within `window_s`, and the
 *   signature equals sdk_hash over the canonical string. constant-ish compare. ZERO leak of why.
 * @param {object} p
 * @param {string} p.key
 * @param {string} p.script_id
 * @param {string} p.client_time  - the `_clienttime` header value
 * @param {string} p.signature    - the `_7s` header value
 * @param {string} p.signature2   - the `_z` header value
 * @param {number} window_s
 * @returns {boolean}
 */
export function sdk_verify(
  p: { key: string; script_id: string; client_time: string; signature: string; signature2: string },
  window_s = 300,
): boolean {

  const __now = Math.floor(Date.now() / 1000)
  const __ct  = Number(p.client_time)
  if (!Number.isFinite(__ct) || Math.abs(__now - __ct) > window_s) return false

  const __sig  = sdk_hash(`${p.key}_cfver1.0_${p.script_id}_time_${__ct}`)
  const __sig2 = sdk_hash(`${p.script_id}|${p.key}|${__ct}|aegis`)

  return __const_eq(__sig, p.signature) && __const_eq(__sig2, p.signature2)

}

// - length-independent, branch-flat string compare (avoid trivial early-exit timing). - \\
function __const_eq(a: string, b: string): boolean {
  if (typeof b !== 'string' || a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return diff === 0
}
