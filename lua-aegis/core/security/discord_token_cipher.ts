import { createCipheriv,
         createDecipheriv,
         createHash,
         randomBytes }              from 'node:crypto'

// - AES-256-GCM encrypt/decrypt for Discord OAuth user tokens persisted in user_discord_tokens.   - \\
// - master key reuses BOT_API_KEY_SECRET — same secret already drives bot_guild_configs.api_key_  - \\
// - ciphertext, so one env var rotates both. accepts hex(64), base64(32), or any passphrase       - \\
// - (sha256'd to 32 bytes). format on the wire: base64(iv[12] || tag[16] || ciphertext).          - \\

const __algo     = 'aes-256-gcm'
const __iv_len   = 12
const __tag_len  = 16

/**
 * @description derive the 32-byte master key from BOT_API_KEY_SECRET env. mirrors lua-aegis-user-bot's
 *   guild_config.manager.ts so both sides agree on the key derivation rule.
 * @returns {Buffer | null}
 */
function __resolve_master_key(): Buffer | null {

  const secret = process.env.BOT_API_KEY_SECRET
  if (!secret) return null

  // - hex(64) → 32 bytes - \\
  if (/^[0-9a-fA-F]{64}$/.test(secret)) return Buffer.from(secret, 'hex')

  // - base64 that decodes to exactly 32 bytes - \\
  try {
    const buf = Buffer.from(secret, 'base64')
    if (buf.length === 32) return buf
  } catch {
    // - fallthrough to sha256 of the raw string - \\
  }

  // - any other string → sha256 to 32 bytes - \\
  return createHash('sha256').update(secret).digest()

}

const __master_key = __resolve_master_key()

/**
 * @description AES-256-GCM encrypt a plaintext token. output: base64(iv[12] || tag[16] || ciphertext).
 * @param {string} plaintext
 * @returns {string}
 */
export function encrypt_discord_token(plaintext: string): string {

  if (!__master_key) {
    throw new Error('BOT_API_KEY_SECRET is not set — cannot persist Discord OAuth tokens (need 32 bytes hex/base64, or any passphrase).')
  }

  const iv     = randomBytes(__iv_len)
  const cipher = createCipheriv(__algo, __master_key, iv)
  const ct     = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()])
  const tag    = cipher.getAuthTag()

  return Buffer.concat([iv, tag, ct]).toString('base64')

}

/**
 * @description AES-256-GCM decrypt; returns null on tamper / bad master key / malformed blob.
 * @param {string} blob - base64(iv[12] || tag[16] || ciphertext)
 * @returns {string | null}
 */
export function decrypt_discord_token(blob: string): string | null {

  if (!__master_key) return null

  try {
    const buf      = Buffer.from(blob, 'base64')
    if (buf.length <= __iv_len + __tag_len) return null
    const iv       = buf.subarray(0,                       __iv_len)
    const tag      = buf.subarray(__iv_len,                __iv_len + __tag_len)
    const ct       = buf.subarray(__iv_len + __tag_len)
    const decipher = createDecipheriv(__algo, __master_key, iv)
    decipher.setAuthTag(tag)
    return Buffer.concat([decipher.update(ct), decipher.final()]).toString('utf8')
  } catch {
    return null
  }

}

/**
 * @description true when BOT_API_KEY_SECRET resolved to a usable 32-byte master key. without it every
 *   at-rest secret (Discord tokens, webhooks, gateway credentials) silently reads back as null, so
 *   health checks and owner-facing surfaces need to be able to ask.
 * @returns {boolean}
 */
export function has_master_key(): boolean {

  return __master_key !== null

}
