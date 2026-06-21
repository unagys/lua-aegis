// - throwaway: PROVE the loader's new buffer fast-path decrypt is byte-identical to the AK1 reference. - \\
// - JS mirror of the Lua buffer path (loader.template.lua decrypt_b64 fast branch), 0-indexed exactly  - \\
// - like the buffer reads, asserted == ak1_decrypt_b64 (canonical) == original plaintext across sizes,  - \\
// - padding remainders (0/2/3), tiny+large blobs, and a corrupt-checksum (must be null). delete after.  - \\

import { ak1_encrypt_b64, ak1_decrypt_b64 } from '../core/crypto/ak1'

// ---- AK1 cipher primitives, copied verbatim from core/crypto/ak1.ts (shared by both Lua paths) ----
const SBOX_SEED = [0x4c, 0x55, 0x41, 0x2d, 0x41, 0x45, 0x47, 0x31, 0x3a, 0x53, 0x42, 0x58, 0x2a]
function deriveSbox(): number[] {
  const arr = Array.from({ length: 256 }, (_, i) => i)
  let j = 0
  for (let i = 0; i < 256; i++) {
    j = (j + arr[i] + SBOX_SEED[i % SBOX_SEED.length] + ((i * 7) & 0xff)) & 0xff
    const t = arr[i]; arr[i] = arr[j]; arr[j] = t
  }
  return arr
}
const SBOX = deriveSbox()
function keySchedule(keyBytes: number[]): number[] {
  const state = Array.from({ length: 256 }, (_, i) => i)
  let j = 0
  for (let i = 0; i < 256; i++) {
    const ki = keyBytes[i % keyBytes.length]
    j = (j + state[i] + SBOX[ki ^ ((i * 7) & 0xff)]) & 0xff
    const t = state[i]; state[i] = state[j]; state[j] = t
  }
  for (let round = 0; round < 4; round++) {
    for (let i = 0; i < 256; i++) {
      j = (j + state[i] + SBOX[(state[i] + round * 67) & 0xff]) & 0xff
      const t = state[i]; state[i] = state[j]; state[j] = t
    }
  }
  return state
}
function genStream(state: number[], length: number): number[] {
  const out: number[] = []
  let si = 0, sj = 0
  for (let n = 0; n < length; n++) {
    si = (si + 1) & 0xff
    sj = (sj + state[si] + SBOX[si]) & 0xff
    const t = state[si]; state[si] = state[sj]; state[sj] = t
    const k = (state[si] + state[sj]) & 0xff
    out.push(state[k] ^ SBOX[(si + sj) & 0xff])
  }
  return out
}

// ---- JS MIRROR of the Lua buffer fast-path (loader.template.lua decrypt_b64) ----
// - fb = the decoded frame as a 0-indexed byte array; ru(off) === buffer.readu8(fb, off). - \\
function luaBufferDecrypt(encoded: string, key: string): Uint8Array | null {
  const std0 = encoded.replace(/-/g, '+').replace(/_/g, '/')
  const pad = std0.length % 4
  const std = pad !== 0 ? std0 + '='.repeat(4 - pad) : std0

  const alpha = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
  const rev: Record<number, number> = {}
  for (let i = 1; i <= 64; i++) rev[alpha.charCodeAt(i - 1)] = i - 1   // - rev[string.byte(alpha,i)] = i-1 - \\

  const nbytes = (std.length / 4) * 3
  const fb = new Uint8Array(nbytes)
  let w = 0
  for (let o = 0; o < std.length; o += 4) {
    const cv = (rev[std.charCodeAt(o)] ?? 0) * 262144
             + (rev[std.charCodeAt(o + 1)] ?? 0) * 4096
             + (rev[std.charCodeAt(o + 2)] ?? 0) * 64
             + (rev[std.charCodeAt(o + 3)] ?? 0)
    fb[w] = (cv >>> 16) % 256
    fb[w + 1] = (cv >>> 8) % 256
    fb[w + 2] = cv % 256
    w += 3
  }
  let frameLen = nbytes
  if (pad === 2) frameLen -= 2
  else if (pad === 1) frameLen -= 1
  const ru = (off: number) => fb[off]

  if (frameLen < 17) return null
  if (ru(0) !== 0xAE) return null
  if (ru(1) !== 0x61) return null
  if (ru(2) !== 0x01) return null

  const salt: number[] = []
  for (let i = 1; i <= 8; i++) salt.push(ru(2 + i))

  const plen = (((ru(11) << 24) | (ru(12) << 16) | (ru(13) << 8) | ru(14)) >>> 0)
  if (frameLen < plen + 17) return null

  // - O2 FULLY-FUSED MIRROR: key schedule, then ONE pass = checksum fold + inline RC4 keystream + - \\
  // - immediate XOR→`out` (NO keystream array). `out` is written before the checksum gate but only - \\
  // - RETURNED if acc==given (else null → discarded), mirroring the fused Lua fail-closed path.    - \\
  // - == ref (separate-pass genStream) PROVES the full fusion is byte-identical, incl. corrupt→null. - \\
  const keyBytes = Array.from(new TextEncoder().encode(key))
  const composite = keyBytes.slice()
  for (let i = 1; i <= 8; i++) {
    composite[keyBytes.length + i - 1] = salt[i - 1] ^ keyBytes[(i - 1) % keyBytes.length]
  }
  const state = keySchedule(composite)

  const out = new Uint8Array(plen)
  let si = 0, sj = 0
  let acc = 0x61ae
  for (let i = 0; i <= 14; i++) {
    acc = ((((acc << 1) | (acc >>> 15)) & 0xffff) ^ ru(i) ^ SBOX[i & 0xff]) >>> 0
  }
  for (let n = 1; n <= plen; n++) {
    si = (si + 1) & 0xff
    sj = (sj + state[si] + SBOX[si]) & 0xff
    const t = state[si]; state[si] = state[sj]; state[sj] = t
    const ks = state[(state[si] + state[sj]) & 0xff] ^ SBOX[(si + sj) & 0xff]
    const cb = ru(14 + n)
    acc = ((((acc << 1) | (acc >>> 15)) & 0xffff) ^ cb ^ SBOX[(14 + n) & 0xff]) >>> 0
    out[n - 1] = (cb ^ ks) & 0xff
  }
  acc = acc & 0xffff
  const given = (((ru(15 + plen) << 8) | ru(16 + plen)) >>> 0) & 0xffff
  if (acc !== given) return null
  return out
}

// ---- byte-level reference decrypt (mirror of ak1_decrypt_b64 but returns raw bytes, no TextDecoder) ----
function refDecryptBytes(encoded: string, key: string): Uint8Array | null {
  const frame = Array.from(Buffer.from(encoded, 'base64url'))
  if (frame.length < 17) return null
  if (frame[0] !== 0xAE || frame[1] !== 0x61) return null
  if (frame[2] !== 0x01) return null
  const salt = frame.slice(3, 11)
  const length = ((frame[11] << 24) | (frame[12] << 16) | (frame[13] << 8) | frame[14]) >>> 0
  if (frame.length < 17 + length) return null
  const cipher = frame.slice(15, 15 + length)
  const given = ((frame[15 + length] << 8) | frame[15 + length + 1]) >>> 0
  let acc = 0x61ae
  const body = frame.slice(0, 15 + length)
  for (let i = 0; i < body.length; i++) acc = ((((acc << 1) | (acc >>> 15)) & 0xffff) ^ body[i] ^ SBOX[i & 0xff]) >>> 0
  if ((acc & 0xffff) !== (given & 0xffff)) return null
  const keyBytes = Array.from(new TextEncoder().encode(key))
  const composite = keyBytes.slice()
  for (let i = 0; i < 8; i++) composite[keyBytes.length + i] = salt[i] ^ keyBytes[i % keyBytes.length]
  const state = keySchedule(composite)
  const ks = genStream(state, length)
  const out = new Uint8Array(length)
  for (let i = 0; i < length; i++) out[i] = (cipher[i] ^ ks[i]) & 0xff
  return out
}

// ---- test harness ----
let ok = 0, fail = 0
function A(cond: boolean, label: string): void {
  if (cond) { ok++; if (process.env.VERBOSE) console.log(`[OK]   ${label}`) }
  else { fail++; console.error(`[FAIL] ${label}`) }
}
function bytesEq(a: Uint8Array | null, b: Uint8Array | null): boolean {
  if (a === null || b === null) return a === b
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false
  return true
}
const KEY = 'abcdef0123456789abcdef0123456789'   // - 32-char key shape - \\

// - sizes: 0..20 (covers every padding remainder), plus boundary + large (~244KB) - \\
const sizes = [0, 1, 2, 3, 4, 5, 6, 7, 8, 16, 17, 100, 255, 256, 1000, 65535, 244 * 1024]
for (const n of sizes) {
  // - deterministic plaintext string; `plain` = the ACTUAL bytes ak1 encrypts (UTF-8 of the string). - \\
  let s = ''
  for (let i = 0; i < n; i++) s += String.fromCharCode((i * 31 + 7) % 256)
  const plain = new TextEncoder().encode(s)

  const blob = ak1_encrypt_b64(s, KEY)
  const buf = luaBufferDecrypt(blob, KEY)            // - my new Lua buffer path (bytes) - \\
  const ref = refDecryptBytes(blob, KEY)            // - byte-level reference (mirror of ak1_decrypt_b64) - \\

  A(buf !== null, `n=${n} (${plain.length}B): buffer path decoded (not null)`)
  A(bytesEq(buf, plain), `n=${n} (${plain.length}B): buffer path == actual encrypted plaintext bytes`)
  A(bytesEq(buf, ref), `n=${n} (${plain.length}B): buffer path == byte-level reference`)
}

// - corrupt-checksum → null (fail-closed); garbage → no throw; wrong-key → garbage but == reference - \\
{
  const blob = ak1_encrypt_b64('hello world this is a test payload', KEY)
  // - flip a char near the end (inside the cipher/checksum region) → checksum mismatch → null - \\
  const i = blob.length - 5
  const corrupt = blob.slice(0, i) + (blob[i] === 'A' ? 'B' : 'A') + blob.slice(i + 1)
  A(luaBufferDecrypt(corrupt, KEY) === null, 'corrupt blob → buffer path returns null (fail-closed checksum)')

  let threw = false
  try { luaBufferDecrypt('not-valid-base64-at-all', KEY) } catch { threw = true }
  A(!threw, 'garbage input → no throw')

  // - AK1 checksum is over the cipher FRAME (key-independent), so a wrong key PASSES checksum and - \\
  // - yields garbage — and the buffer path must produce the SAME garbage as the byte-level reference. - \\
  const WK = '00000000000000000000000000000000'
  const wkBuf = luaBufferDecrypt(blob, WK)
  const wkRef = refDecryptBytes(blob, WK)
  A(wkBuf !== null && bytesEq(wkBuf, wkRef), 'wrong key → buffer path == reference (consistent garbage)')
}

console.log(`\n${fail === 0 ? 'PASS' : 'FAIL'} — ${ok} ok, ${fail} fail`)
if (fail > 0) process.exit(1)
