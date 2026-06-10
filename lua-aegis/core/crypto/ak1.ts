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
 * @param {ArrayLike<number>} bytes - frame bytes (excluding the checksum field itself)
 * @param {number} [n=bytes.length] - number of leading bytes to fold (lets callers pass a typed-array
 *   view without slicing a sub-copy first)
 * @returns {number} 16-bit checksum
 */
function _checksum(bytes: ArrayLike<number>, n: number = bytes.length): number {
  let acc = 0x61AE
  for (let i = 0; i < n; i++) {
    acc = (((acc << 1) | (acc >>> 15)) & 0xffff) ^ bytes[i] ^ __SBOX[i & 0xff]
  }
  return acc & 0xffff
}

/**
 * @description build the AK1 composite key — key_bytes ++ (salt[i] XOR key[i % keylen]).
 * @param {Uint8Array} key_bytes - raw key bytes
 * @param {Uint8Array} salt - 8 salt bytes
 * @returns {Uint8Array} composite key fed to the key schedule
 */
function _composite_key(key_bytes: Uint8Array, salt: Uint8Array): Uint8Array {
  const composite = new Uint8Array(key_bytes.length + salt.length)
  composite.set(key_bytes)
  for (let i = 0; i < salt.length; i++) {
    composite[key_bytes.length + i] = salt[i] ^ key_bytes[i % key_bytes.length]
  }
  return composite
}

/**
 * @description fused keystream + XOR pass over a byte buffer. Produces output byte-identical to
 *   `data[i] ^ _gen_stream(state, data.length)[i]`, but writes straight into a Uint8Array instead of
 *   allocating boxed-number arrays — the hot path for large script blobs (~500KB). `state` is mutated.
 * @param {number[]} state - state array from _key_schedule
 * @param {Uint8Array} data - bytes to XOR with the keystream
 * @returns {Uint8Array} XOR result (same length as data)
 */
function _xor_stream(state: number[], data: Uint8Array): Uint8Array {
  const out = new Uint8Array(data.length)
  let si = 0, sj = 0

  for (let n = 0; n < data.length; n++) {
    si        = (si + 1) & 0xff
    sj        = (sj + state[si] + __SBOX[si]) & 0xff
    const tmp = state[si]; state[si] = state[sj]; state[sj] = tmp
    const k   = (state[si] + state[sj]) & 0xff
    out[n]    = data[n] ^ (state[k] ^ __SBOX[(si + sj) & 0xff])
  }

  return out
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
  const salt        = crypto.getRandomValues(new Uint8Array(8))
  const composite   = _composite_key(key_bytes, salt)

  const state  = _key_schedule(composite)
  const cipher = _xor_stream(state, plain_bytes)
  const length = plain_bytes.length

  // - assemble the frame straight into one buffer: 2 magic + 1 ver + 8 salt + 4 len + cipher + 2 chk. - \\
  // - byte-for-byte identical layout to the spread-built version, no per-byte boxed-array allocation.   - \\
  const __head = 15
  const frame  = new Uint8Array(__head + length + 2)
  frame[0] = __MAGIC[0]
  frame[1] = __MAGIC[1]
  frame[2] = __VERSION
  frame.set(salt, 3)
  frame[11] = (length >>> 24) & 0xff
  frame[12] = (length >>> 16) & 0xff
  frame[13] = (length >>>  8) & 0xff
  frame[14] =  length         & 0xff
  frame.set(cipher, __head)

  const chk = _checksum(frame, __head + length)
  frame[__head + length]     = (chk >>> 8) & 0xff
  frame[__head + length + 1] =  chk        & 0xff

  return Buffer.from(frame).toString('base64url')

}

/**
 * @description AK1-decrypt a base64url-encoded AK1 ciphertext (from ak1_encrypt_b64)
 * @param {string} encoded - base64url string from ak1_encrypt_b64
 * @param {string} key     - raw 32-char user key
 * @returns {string | null} decrypted UTF-8 plaintext, or null on auth/format error
 */
export function ak1_decrypt_b64(encoded: string, key: string): string | null {
  try {
    const raw = Buffer.from(encoded, 'base64url')

    if (raw.length < 17)                                 return null
    if (raw[0] !== __MAGIC[0] || raw[1] !== __MAGIC[1])  return null
    if (raw[2] !== __VERSION)                            return null

    const length = (raw[11] << 24) | (raw[12] << 16) | (raw[13] << 8) | raw[14]

    if (raw.length < 17 + length) return null

    const given_chk = (raw[15 + length] << 8) | raw[15 + length + 1]
    const body_chk  = _checksum(raw, 15 + length)

    if (body_chk !== given_chk) return null

    // - subarray views (no copy); _xor_stream reads the cipher view and writes a fresh output buffer. - \\
    const salt      = raw.subarray(3, 11)
    const cipher    = raw.subarray(15, 15 + length)
    const key_bytes = new TextEncoder().encode(key)
    const composite = _composite_key(key_bytes, salt)

    const state = _key_schedule(composite)
    const plain = _xor_stream(state, cipher)

    return new TextDecoder().decode(plain)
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
