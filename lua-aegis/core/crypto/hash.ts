// - SHA-256 and SHA-512 hashing utilities - \\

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
    Buffer.from(secret, 'hex'),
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
    Buffer.from(secret, 'hex'),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['verify'],
  )
  const sig_bytes = Buffer.from(signature, 'hex')
  return crypto.subtle.verify('HMAC', key, sig_bytes, enc.encode(message))
}
