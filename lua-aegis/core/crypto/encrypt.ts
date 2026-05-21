// - AES-256-GCM encryption for script files - \\
// - env.encryption_key must be a 32-byte hex string (64 chars) - \\

const __algo = 'AES-GCM'

/**
 * @description import the raw hex key into a CryptoKey
 * @param {string} hex_key - 64-char hex string (32 bytes)
 * @returns {Promise<CryptoKey>}
 */
async function import_key(hex_key: string): Promise<CryptoKey> {
  const bytes = Buffer.from(hex_key, 'hex')
  return crypto.subtle.importKey(
    'raw', bytes, { name: __algo }, false, ['encrypt', 'decrypt'],
  )
}

/**
 * @description encrypt a script buffer with AES-256-GCM
 * @param {Buffer} plaintext
 * @param {string} hex_key
 * @returns {Promise<{ iv: string; ciphertext: string; tag_length: number }>}
 */
export async function encrypt_script(
  plaintext: Buffer,
  hex_key  : string,
): Promise<{ iv: string; ciphertext: string }> {
  const key = await import_key(hex_key)
  const iv  = crypto.getRandomValues(new Uint8Array(12))

  const encrypted = await crypto.subtle.encrypt(
    { name: __algo, iv, tagLength: 128 },
    key,
    plaintext.buffer.slice(plaintext.byteOffset, plaintext.byteOffset + plaintext.byteLength) as ArrayBuffer,
  )

  return {
    iv        : Buffer.from(iv).toString('base64'),
    ciphertext: Buffer.from(encrypted).toString('base64'),
  }
}

/**
 * @description decrypt a script buffer with AES-256-GCM
 * @param {string} ciphertext_b64
 * @param {string} iv_b64
 * @param {string} hex_key
 * @returns {Promise<Buffer>}
 */
export async function decrypt_script(
  ciphertext_b64: string,
  iv_b64        : string,
  hex_key       : string,
): Promise<Buffer> {
  const key        = await import_key(hex_key)
  const iv         = Buffer.from(iv_b64,         'base64')
  const ciphertext = Buffer.from(ciphertext_b64, 'base64')

  const decrypted = await crypto.subtle.decrypt(
    { name: __algo, iv, tagLength: 128 },
    key,
    ciphertext,
  )

  return Buffer.from(decrypted)
}
