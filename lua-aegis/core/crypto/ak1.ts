// - AK1: Aegis-Krypt v1 — proprietary symmetric stream cipher for lua-aegis - \\
// - internal algorithm; do not expose, publish, or reverse-engineer - \\

// - frame markers - \\
const __MAGIC   = [0xAE, 0x61]
const __VERSION = 0x01

// - internal seed "LUA-AEG1:SBX*" drives S-box derivation; changing this breaks all tokens - \\
const __SBOX_SEED = [
  0x4c, 0x55, 0x41, 0x2d, 0x41, 0x45, 0x47, 0x31,
  0x3a, 0x53, 0x42, 0x58, 0x2a,
]

/**
 * @description derive the AK1 S-box permutation from the internal seed
 * @returns {readonly number[]} 256-entry substitution table (0-indexed)
 */
function _derive_sbox(): readonly number[] {
  const arr: number[] = Array.from({ length: 256 }, (_, i) => i)
  let j = 0
  for (let i = 0; i < 256; i++) {
    j         = (j + arr[i] + __SBOX_SEED[i % __SBOX_SEED.length] + (i * 7 & 0xff)) & 0xff
    const tmp = arr[i]; arr[i] = arr[j]; arr[j] = tmp
  }
  return arr
}

const __SBOX = _derive_sbox()

// - 16-char nibble alphabet — defines the AK1 wire format visual style - \\
// - each byte = 2 chars; output is alphanumeric-only, unrecognisable as any standard encoding - \\
const __ALPHA = '01379EGIJOQTabkl'

/**
 * @description encode a byte array to AK1 wire string (2 nibble-chars per byte)
 * @param {number[]} frame
 * @returns {string}
 */
function _wire_encode(frame: number[]): string {
  const out: string[] = []
  for (const b of frame) {
    out.push(__ALPHA[(b >>> 4) & 0xf])
    out.push(__ALPHA[b & 0xf])
  }
  return out.join('')
}

/**
 * @description decode an AK1 wire string back to byte array
 * @param {string} s
 * @returns {number[] | null} null if invalid char or odd length
 */
function _wire_decode(s: string): number[] | null {
  if (s.length % 2 !== 0) return null
  const rev: Record<string, number> = {}
  for (let i = 0; i < 16; i++) rev[__ALPHA[i]] = i
  const out: number[] = []
  for (let i = 0; i < s.length; i += 2) {
    const hi = rev[s[i]], lo = rev[s[i + 1]]
    if (hi === undefined || lo === undefined) return null
    out.push((hi << 4) | lo)
  }
  return out
}

/**
 * @description AK1 key schedule — expands composite key into a permuted state array
 * @param {Uint8Array} key_bytes - composite key (user key ++ salt-mix)
 * @returns {number[]} 256-element state array
 */
function _key_schedule(key_bytes: Uint8Array): number[] {
  const state: number[] = Array.from({ length: 256 }, (_, i) => i)
  let j = 0

  for (let i = 0; i < 256; i++) {
    const ki  = key_bytes[i % key_bytes.length]
    j         = (j + state[i] + __SBOX[ki ^ (i * 7 & 0xff)]) & 0xff
    const tmp = state[i]; state[i] = state[j]; state[j] = tmp
  }

  // - 4 extra diffusion rounds increase avalanche — do not remove - \\
  for (let round = 0; round < 4; round++) {
    for (let i = 0; i < 256; i++) {
      j         = (j + state[i] + __SBOX[(state[i] + round * 67) & 0xff]) & 0xff
      const tmp = state[i]; state[i] = state[j]; state[j] = tmp
    }
  }

  return state
}

/**
 * @description generate AK1 keystream bytes from a scheduled state (state is mutated)
 * @param {number[]} state  - state array from _key_schedule
 * @param {number}   length - number of keystream bytes to produce
 * @returns {number[]} keystream bytes
 */
function _gen_stream(state: number[], length: number): number[] {
  const out: number[] = []
  let si = 0, sj = 0

  for (let n = 0; n < length; n++) {
    si        = (si + 1) & 0xff
    sj        = (sj + state[si] + __SBOX[si]) & 0xff
    const tmp = state[si]; state[si] = state[sj]; state[sj] = tmp
    const k   = (state[si] + state[sj]) & 0xff
    out.push(state[k] ^ __SBOX[(si + sj) & 0xff])
  }

  return out
}

/**
 * @description AK1 rolling 16-bit checksum over frame bytes
 * @param {number[]} bytes - frame bytes (excluding the checksum field itself)
 * @returns {number} 16-bit checksum
 */
function _checksum(bytes: number[]): number {
  let acc = 0x61AE
  for (let i = 0; i < bytes.length; i++) {
    acc = (((acc << 1) | (acc >>> 15)) & 0xffff) ^ bytes[i] ^ __SBOX[i & 0xff]
  }
  return acc & 0xffff
}

/**
 * @description AK1-encrypt a UTF-8 plaintext string
 *
 *   Frame layout (before base64url encoding):
 *     [0..1]         magic   0xAE 0x61
 *     [2]            version 0x01
 *     [3..10]        salt    8 random bytes
 *     [11..14]       length  u32 big-endian (plaintext byte count)
 *     [15..15+len-1] cipher  XOR(plaintext, keystream)
 *     [15+len..16+len] checksum 16-bit rolling checksum
 *
 * @param {string} plaintext - UTF-8 payload to encrypt
 * @param {string} key       - raw 32-char user key
 * @returns {string} AK1 wire-encoded ciphertext
 */
export function ak1_encrypt(plaintext: string, key: string): string {
  const enc         = new TextEncoder()
  const plain_bytes = enc.encode(plaintext)
  const key_bytes   = enc.encode(key)

  // - 8-byte random salt ensures unique ciphertext for identical plaintexts - \\
  const salt = Array.from(crypto.getRandomValues(new Uint8Array(8)))

  // - composite key: key_bytes || (salt[i] XOR key[i % keylen]) for i in 0..7 - \\
  const composite = new Uint8Array(key_bytes.length + salt.length)
  composite.set(key_bytes)
  for (let i = 0; i < salt.length; i++) {
    composite[key_bytes.length + i] = salt[i] ^ key_bytes[i % key_bytes.length]
  }

  const state  = _key_schedule(composite)
  const stream = _gen_stream(state, plain_bytes.length)
  const cipher = Array.from(plain_bytes).map((b, i) => b ^ stream[i])
  const length = plain_bytes.length

  // - assemble frame: magic + version + salt + length + cipher - \\
  const frame: number[] = [
    ...__MAGIC,
    __VERSION,
    ...salt,
    (length >>> 24) & 0xff,
    (length >>> 16) & 0xff,
    (length >>>  8) & 0xff,
     length         & 0xff,
    ...cipher,
  ]

  const chk = _checksum(frame)
  frame.push((chk >>> 8) & 0xff, chk & 0xff)

  return _wire_encode(frame)
}

/**
 * @description AK1-encrypt a UTF-8 plaintext string — returns base64url of raw frame bytes
 *   ~33% shorter than wire-encoded output. client must base64url-decode before AK1 frame parsing.
 * @param {string} plaintext - UTF-8 payload to encrypt
 * @param {string} key       - raw 32-char user key
 * @returns {string} base64url string
 */
export function ak1_encrypt_b64(plaintext: string, key: string): string {

  const enc         = new TextEncoder()
  const plain_bytes = enc.encode(plaintext)
  const key_bytes   = enc.encode(key)
  const salt        = Array.from(crypto.getRandomValues(new Uint8Array(8)))
  const composite   = new Uint8Array(key_bytes.length + salt.length)
  composite.set(key_bytes)
  for (let i = 0; i < salt.length; i++) {
    composite[key_bytes.length + i] = salt[i] ^ key_bytes[i % key_bytes.length]
  }

  const state  = _key_schedule(composite)
  const stream = _gen_stream(state, plain_bytes.length)
  const cipher = Array.from(plain_bytes).map((b, i) => b ^ stream[i])
  const length = plain_bytes.length

  const frame: number[] = [
    ...__MAGIC,
    __VERSION,
    ...salt,
    (length >>> 24) & 0xff,
    (length >>> 16) & 0xff,
    (length >>>  8) & 0xff,
     length         & 0xff,
    ...cipher,
  ]

  const chk = _checksum(frame)
  frame.push((chk >>> 8) & 0xff, chk & 0xff)

  return Buffer.from(Uint8Array.from(frame)).toString('base64url')

}

/**
 * @description AK1-decrypt a base64url-encoded AK1 ciphertext (from ak1_encrypt_b64)
 * @param {string} encoded - base64url string from ak1_encrypt_b64
 * @param {string} key     - raw 32-char user key
 * @returns {string | null} decrypted UTF-8 plaintext, or null on auth/format error
 */
export function ak1_decrypt_b64(encoded: string, key: string): string | null {
  try {
    const raw   = Buffer.from(encoded, 'base64url')
    const frame = Array.from(raw)

    if (frame[0] !== __MAGIC[0] || frame[1] !== __MAGIC[1]) return null
    if (frame[2] !== __VERSION)                              return null
    if (frame.length < 17)                                   return null

    const salt   = frame.slice(3, 11)
    const length = (frame[11] << 24) | (frame[12] << 16) | (frame[13] << 8) | frame[14]

    if (frame.length < 17 + length) return null

    const cipher    = frame.slice(15, 15 + length)
    const given_chk = (frame[15 + length] << 8) | frame[15 + length + 1]
    const body_chk  = _checksum(frame.slice(0, 15 + length))

    if (body_chk !== given_chk) return null

    const enc       = new TextEncoder()
    const key_bytes = enc.encode(key)
    const composite = new Uint8Array(key_bytes.length + salt.length)
    composite.set(key_bytes)
    for (let i = 0; i < salt.length; i++) {
      composite[key_bytes.length + i] = salt[i] ^ key_bytes[i % key_bytes.length]
    }

    const state  = _key_schedule(composite)
    const stream = _gen_stream(state, length)
    const plain  = cipher.map((b, i) => b ^ stream[i])

    return new TextDecoder().decode(new Uint8Array(plain))
  } catch {
    return null
  }
}

/**
 * @description AK1-decrypt a wire-encoded AK1 ciphertext
 * @param {string} encoded - AK1 wire string from ak1_encrypt
 * @param {string} key     - raw 32-char user key
 * @returns {string | null} decrypted UTF-8 plaintext, or null on auth/format error
 */
export function ak1_decrypt(encoded: string, key: string): string | null {
  try {
    const frame = _wire_decode(encoded)
    if (!frame) return null

    if (frame[0] !== __MAGIC[0] || frame[1] !== __MAGIC[1]) return null
    if (frame[2] !== __VERSION)                              return null
    if (frame.length < 17)                                   return null

    const salt   = frame.slice(3, 11)
    const length = (frame[11] << 24) | (frame[12] << 16) | (frame[13] << 8) | frame[14]

    if (frame.length < 17 + length) return null

    const cipher    = frame.slice(15, 15 + length)
    const given_chk = (frame[15 + length] << 8) | frame[15 + length + 1]
    const body_chk  = _checksum(frame.slice(0, 15 + length))

    if (body_chk !== given_chk) return null

    const enc       = new TextEncoder()
    const key_bytes = enc.encode(key)
    const composite = new Uint8Array(key_bytes.length + salt.length)
    composite.set(key_bytes)
    for (let i = 0; i < salt.length; i++) {
      composite[key_bytes.length + i] = salt[i] ^ key_bytes[i % key_bytes.length]
    }

    const state  = _key_schedule(composite)
    const stream = _gen_stream(state, length)
    const plain  = cipher.map((b, i) => b ^ stream[i])

    return new TextDecoder().decode(new Uint8Array(plain))
  } catch {
    return null
  }
}
