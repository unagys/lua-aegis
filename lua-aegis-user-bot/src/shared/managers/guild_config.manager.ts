import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto'
import { get_supabase } from '@integrations/db/supabase'

// - bot_guild_configs manager — guild → Lua Aegis account binding.                   - \\
// - api_key is persisted encrypted (AES-256-GCM) so /login survives bot restarts.    - \\
// - per-panel data lives in bot_guild_panels (see guild_panels.manager.ts).          - \\
// - legacy panel-* columns from migration 021 still exist on this table (additive    - \\
//   schema policy) but are NOT read or written by current code.                      - \\

const __collection = 'bot_guild_configs'

export interface bot_guild_config {
  guild_id     : string
  account_id   : string
  api_key_hash : string
  created_at   : string
  updated_at   : string
}

// - in-process plaintext api_key cache (lazy-warmed from DB ciphertext on first use). - \\
const __api_key_cache = new Map<string, string>()

// !!! ENCRYPTION (AES-256-GCM, master key from BOT_API_KEY_SECRET) !!! \\

/**
 * @description derive the 32-byte master key from BOT_API_KEY_SECRET. accepts hex(64), base64(44/48), or any string (sha256'd).
 * @returns {Buffer | null}
 */
function __resolve_master_key(): Buffer | null {

  const secret = process.env.BOT_API_KEY_SECRET
  if (!secret) return null

  if (/^[0-9a-fA-F]{64}$/.test(secret)) return Buffer.from(secret, 'hex')

  try {
    const buf = Buffer.from(secret, 'base64')
    if (buf.length === 32) return buf
  } catch {
    // - fallthrough to sha256 of the raw string - \\
  }

  return createHash('sha256').update(secret).digest()

}

const __master_key = __resolve_master_key()

/**
 * @description AES-256-GCM encrypt the plaintext key. output: base64(iv[12]|tag[16]|ciphertext).
 * @param {string} plaintext
 * @returns {string}
 */
function __encrypt_api_key(plaintext: string): string {

  if (!__master_key) {
    throw new Error('BOT_API_KEY_SECRET is not set — cannot persist API keys (need 32 bytes hex/base64, or any passphrase).')
  }

  const iv     = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', __master_key, iv)
  const ct     = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()])
  const tag    = cipher.getAuthTag()

  return Buffer.concat([iv, tag, ct]).toString('base64')

}

/**
 * @description AES-256-GCM decrypt; returns null on tamper / bad master key.
 * @param {string} blob - base64(iv[12]|tag[16]|ciphertext)
 * @returns {string | null}
 */
function __decrypt_api_key(blob: string): string | null {

  if (!__master_key) return null

  try {
    const buf      = Buffer.from(blob, 'base64')
    const iv       = buf.subarray(0,  12)
    const tag      = buf.subarray(12, 28)
    const ct       = buf.subarray(28)
    const decipher = createDecipheriv('aes-256-gcm', __master_key, iv)
    decipher.setAuthTag(tag)
    return Buffer.concat([decipher.update(ct), decipher.final()]).toString('utf8')
  } catch {
    return null
  }

}

// !!! HASH (kept for parity / fast equality lookups) !!! \\

/**
 * @description sha256-hex an api_key for at-rest hash column.
 * @param {string} api_key
 * @returns {string}
 */
export function hash_api_key(api_key: string): string {

  return createHash('sha256').update(api_key).digest('hex')

}

// !!! CRUD !!! \\

/**
 * @description fetch the config row for a guild, or null when not logged in.
 * @param {string} guild_id
 * @returns {Promise<bot_guild_config | null>}
 */
export async function get_guild_config(guild_id: string): Promise<bot_guild_config | null> {

  const { data, error } = await get_supabase()
    .from(__collection)
    .select('guild_id, account_id, api_key_hash, created_at, updated_at')
    .eq('guild_id', guild_id)
    .maybeSingle()

  if (error) throw error
  return (data as bot_guild_config | null) ?? null

}

/**
 * @description upsert the (guild → account) binding — used by /login.
 *   stores both the sha256 hash (existing) and an AES-256-GCM ciphertext (so the bot can recover the plaintext after restart).
 * @param {string} guild_id
 * @param {{ account_id: string; api_key: string }} patch - plaintext api_key; the manager hashes + encrypts internally
 * @returns {Promise<bot_guild_config>}
 */
export async function upsert_guild_config(

  guild_id: string,
  patch   : { account_id: string; api_key: string },

): Promise<bot_guild_config> {

  const __row = {
    guild_id,
    account_id         : patch.account_id,
    api_key_hash       : hash_api_key(patch.api_key),
    api_key_ciphertext : __encrypt_api_key(patch.api_key),
  }

  const { data, error } = await get_supabase()
    .from(__collection)
    .upsert(__row, { onConflict: 'guild_id' })
    .select('guild_id, account_id, api_key_hash, created_at, updated_at')
    .single()

  if (error) throw error

  // - warm the cache so the same process doesn't have to round-trip + decrypt on the next call - \\
  __api_key_cache.set(guild_id, patch.api_key)

  return data as bot_guild_config

}

/**
 * @description delete the guild config — used by /logout. cascades to bot_guild_panels (FK on delete cascade).
 * @param {string} guild_id
 * @returns {Promise<void>}
 */
export async function delete_guild_config(guild_id: string): Promise<void> {

  const { error } = await get_supabase()
    .from(__collection)
    .delete()
    .eq('guild_id', guild_id)

  if (error) throw error

  __api_key_cache.delete(guild_id)

}

/**
 * @description resolve the plaintext api_key for a guild — checks in-process cache first, then decrypts from DB.
 *   returns null when the guild is not logged in or the stored ciphertext fails to decrypt (e.g. wrong master key).
 * @param {string} guild_id
 * @returns {Promise<string | null>}
 */
export async function get_api_key(guild_id: string): Promise<string | null> {

  const __hit = __api_key_cache.get(guild_id)
  if (__hit) return __hit

  const { data, error } = await get_supabase()
    .from(__collection)
    .select('api_key_ciphertext')
    .eq('guild_id', guild_id)
    .maybeSingle()

  if (error) throw error
  if (!data || !data.api_key_ciphertext) return null

  const plain = __decrypt_api_key(data.api_key_ciphertext as string)
  if (!plain) return null

  __api_key_cache.set(guild_id, plain)
  return plain

}
