import { encrypt_discord_token, decrypt_discord_token } from '@core/security/discord_token_cipher'

// - at-rest cipher for project webhook URLs (settings.{exec,alert,deploy}_logs_wh). a Discord      - \\
// -  webhook URL is a bearer secret — anyone holding it can post to the channel — so it must not    - \\
// -  sit in plaintext in a DB dump / Supabase console. reuses the AES-256-GCM primitive from        - \\
// -  discord_token_cipher (same BOT_API_KEY_SECRET master key, so one env var rotates both) and     - \\
// -  adds a version marker + a plaintext-tolerant read: legacy rows keep working and migrate lazily  - \\
// -  on their next write, so no forced backfill is needed for correctness.                           - \\

const __marker = 'enc:v1:'

/**
 * @description encrypt a webhook URL for storage. call only on a non-empty plaintext URL.
 * @param {string} url - plaintext webhook URL
 * @returns {string} versioned ciphertext: 'enc:v1:' + base64(iv || tag || ciphertext)
 */
export function encrypt_webhook(url: string): string {

  return __marker + encrypt_discord_token(url)

}

/**
 * @description decrypt a stored webhook value. tolerates three shapes: null/empty → null; legacy
 *   plaintext with no marker → returned unchanged; 'enc:v1:' ciphertext → decrypted (null on tamper /
 *   missing key). fail-closed: a value that can't be decrypted returns null rather than leaking a blob.
 * @param {string | null | undefined} stored - value read from project.settings
 * @returns {string | null} plaintext URL or null
 */
export function decrypt_webhook(stored: string | null | undefined): string | null {

  if (!stored)                      return null
  if (!stored.startsWith(__marker)) return stored
  return decrypt_discord_token(stored.slice(__marker.length))

}

/**
 * @description true when a stored value is already encrypted (carries the version marker). used by
 *   the backfill to skip already-encrypted rows so it stays idempotent.
 * @param {string | null | undefined} stored
 * @returns {boolean}
 */
export function is_encrypted_webhook(stored: string | null | undefined): boolean {

  return typeof stored === 'string' && stored.startsWith(__marker)

}
