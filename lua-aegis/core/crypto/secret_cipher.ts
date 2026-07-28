import { encrypt_discord_token, decrypt_discord_token } from '@core/security/discord_token_cipher'

// - at-rest cipher for arbitrary secret blobs (payment-gateway credentials JSON). same AES-256-GCM      - \\
// - primitive + BOT_API_KEY_SECRET master key as webhook_cipher, versioned + plaintext-tolerant so a     - \\
// - value that can't be decrypted fails closed (returns null) rather than leaking a blob. one env var    - \\
// - rotates Discord tokens, webhook URLs, and gateway creds.                                             - \\

const __marker = 'enc:v1:'

/**
 * @description encrypt a secret string (e.g. JSON of gateway creds) for storage.
 * @param {string} plaintext
 * @returns {string} 'enc:v1:' + base64(iv || tag || ciphertext)
 */
export function encrypt_secret(plaintext: string): string {

  return __marker + encrypt_discord_token(plaintext)

}

/**
 * @description decrypt a stored secret. null/empty → null; legacy plaintext (no marker) → unchanged;
 *   'enc:v1:' → decrypted (null on tamper / missing key). fail-closed.
 * @param {string | null | undefined} stored
 * @returns {string | null}
 */
export function decrypt_secret(stored: string | null | undefined): string | null {

  if (!stored)                      return null
  if (!stored.startsWith(__marker)) return stored
  return decrypt_discord_token(stored.slice(__marker.length))

}
