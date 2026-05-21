// - SHA-256 and SHA-512 hashing utilities - \\

/**
 * @description decode an HMAC key string into raw bytes. accepts a 64-char hex string (32-byte
 *   key, the documented .env.example format) and decodes it to raw bytes. ANY other shape is
 *   treated as utf8 so the FULL string contributes to the key — avoids Buffer.from(s,'hex')
 *   silently stopping at the first non-hex char and collapsing a misconfigured secret to a few
 *   bytes. fails loud on a too-short result so a broken secret can't downgrade the HMAC.
 * @param {string} secret - hex-encoded 32-byte key, or any utf8 key string
 * @returns {ArrayBuffer} raw key material (>= 16 bytes)
 */
function __decode_key_material(secret: string): ArrayBuffer {

  const __is_hex_key = secret.length === 64 && /^[0-9a-fA-F]+$/.test(secret)
  const __buf        = __is_hex_key ? Buffer.from(secret, 'hex') : Buffer.from(secret, 'utf8')
  if (__buf.length < 16) {
    throw new Error('[ - HASH - ] HMAC key material too short (<16 bytes) — refusing to sign/verify with a weak key')
  }
  // - return a freshly-allocated ArrayBuffer so Web Crypto importKey accepts it (Buffer's      - \\
  // - ArrayBufferLike/SharedArrayBuffer-typed backing is rejected by the BufferSource overload). - \\
  const __out = new Uint8Array(__buf.length)
  __out.set(__buf)
  return __out.buffer

}

/**
 * @description hash a string with SHA-256 using Web Crypto API
 * @param {string} input
 * @returns {Promise<string>} hex digest
 */
export async function sha256(input: string): Promise<string> {
  const enc    = new TextEncoder()
  const hash   = await crypto.subtle.digest('SHA-256', enc.encode(input))
  return Buffer.from(hash).toString('hex')
}

/**
 * @description hash an IP address for storage (non-reversible pseudonymization)
 * @param {string} ip
 * @param {string} salt
 * @returns {Promise<string>} first 16 hex chars of SHA-256
 */
export async function hash_ip(ip: string, salt: string): Promise<string> {
  const full = await sha256(`${salt}:${ip}`)
  return full.slice(0, 16)
}

/**
 * @description hash an executor fingerprint with a server secret — full SHA-256
 * @param {string} fingerprint - raw executor fingerprint value
 * @param {string} secret      - server-side secret (SESSION_SECRET)
 * @returns {Promise<string>} full hex SHA-256 digest
 */
export async function hash_hwid(fingerprint: string, secret: string): Promise<string> {
  return sha256(`${secret}:hwid:${fingerprint}`)
}

/**
 * @description HMAC-SHA-256 signing
 * @param {string} message
 * @param {string} secret - hex-encoded key
 * @returns {Promise<string>} hex signature
 */
export async function hmac_sign(message: string, secret: string): Promise<string> {
  const enc = new TextEncoder()
  const key = await crypto.subtle.importKey(
    'raw',
    __decode_key_material(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  )
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(message))
  return Buffer.from(sig).toString('hex')
}

/**
 * @description verify HMAC-SHA-256 signature (constant-time compare via subtle)
 * @param {string} message
 * @param {string} signature - hex signature to verify
 * @param {string} secret - hex-encoded key
 * @returns {Promise<boolean>}
 */
export async function hmac_verify(
  message  : string,
  signature: string,
  secret   : string,
): Promise<boolean> {
  const enc      = new TextEncoder()
  const key      = await crypto.subtle.importKey(
    'raw',
    __decode_key_material(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['verify'],
  )
  const sig_bytes = Buffer.from(signature, 'hex')
  return crypto.subtle.verify('HMAC', key, sig_bytes, enc.encode(message))
}
