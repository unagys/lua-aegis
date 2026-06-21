import { get_supabase }            from '@core/database/supabase'
import { encrypt_discord_token,
         decrypt_discord_token }   from '@core/security/discord_token_cipher'

// - bot_guild_configs DAL — per-Discord-guild config for the lua-aegis-user-bot - \\
// - one row per guild that has run /login. created on /login, updated on /set_panel, removed on /logout. - \\
// -                                                                                                       - \\
// - modlog_webhook_url is now encrypted at rest (migration 087, modlog_webhook_url_ciphertext column).    - \\
// - the DAL hides the column split: reads decrypt ciphertext (auto-migrating legacy plaintext rows on     - \\
// - the side), writes always encrypt + null the plaintext column. callers see plaintext on both sides.    - \\

export interface bot_guild_config_row {
  guild_id           : string
  account_id         : string
  api_key_hash       : string | null                 // - nullable after migration 086: "logged out" rows clear both key fields - \\
  api_key_ciphertext : string | null                 // - AES-256-GCM (BOT_API_KEY_SECRET); migration 025 - \\
  project_uuid       : string | null
  manager_role_id    : string | null
  buyer_role_id      : string | null
  panel_channel_id   : string | null
  panel_message_id   : string | null
  panel_title        : string | null
  panel_description  : string | null
  loader_script_text : string | null
  modlog_webhook_url : string | null                 // - DAL-decrypted plaintext; on-disk lives in modlog_webhook_url_ciphertext (migration 087) - \\
  mod_log_channel_id : string | null                 // - migration 085 - \\
  bot_bio            : string | null                 // - dashboard cache of the bot's per-guild member bio (migration 106) - \\
  created_at         : string
  updated_at         : string
}

// - shape of the raw row coming back from supabase, BEFORE the DAL collapses the two webhook columns - \\
// - into a single decrypted plaintext field on bot_guild_config_row.                                  - \\
interface __raw_row extends Omit<bot_guild_config_row, 'modlog_webhook_url'> {
  modlog_webhook_url             : string | null   // - legacy plaintext, written by pre-087 code; nulled on next write - \\
  modlog_webhook_url_ciphertext  : string | null   // - canonical encrypted form post-migration 087 - \\
}

/**
 * @description collapse the two webhook columns into a single plaintext value. prefers the encrypted
 *   column; falls back to legacy plaintext when ciphertext is absent. fires a one-shot re-encrypt on
 *   legacy rows so subsequent reads hit the ciphertext path.
 * @param {__raw_row} raw
 * @returns {bot_guild_config_row}
 */
function __collapse_row(raw: __raw_row): bot_guild_config_row {

  let resolved: string | null = null

  if (raw.modlog_webhook_url_ciphertext) {
    resolved = decrypt_discord_token(raw.modlog_webhook_url_ciphertext)
  }

  if (resolved === null && raw.modlog_webhook_url) {
    resolved = raw.modlog_webhook_url
    // - legacy row: auto-migrate. fire-and-forget so reads stay fast. - \\
    try {
      const __ct = encrypt_discord_token(raw.modlog_webhook_url)
      void get_supabase()
        .from('bot_guild_configs')
        .update({ modlog_webhook_url_ciphertext: __ct, modlog_webhook_url: null })
        .eq('guild_id', raw.guild_id)
        .then(() => undefined)
    } catch {
      // - secret missing → leave the legacy plaintext alone; caller still gets the URL. - \\
    }
  }

  const { modlog_webhook_url_ciphertext, modlog_webhook_url, ...rest } = raw
  return { ...rest, modlog_webhook_url: resolved }

}

/**
 * @description fetch the config row for a Discord guild
 * @param {string} guild_id
 * @returns {Promise<bot_guild_config_row | null>}
 */
export async function bot_guild_config_get(guild_id: string): Promise<bot_guild_config_row | null> {

  const { data, error } = await get_supabase()
    .from('bot_guild_configs')
    .select('*')
    .eq('guild_id', guild_id)
    .maybeSingle()

  if (error) throw error
  return data ? __collapse_row(data as __raw_row) : null

}

/**
 * @description upsert the config row for a Discord guild — used by /login (account_id + api_key_hash)
 *   and by /set_panel (panel + role + project + loader fields). caller passes only the fields it owns.
 *   when patch.modlog_webhook_url is supplied (including null), the DAL encrypts into the ciphertext
 *   column and nulls the legacy plaintext column to keep the on-disk shape consistent.
 * @param {string} guild_id
 * @param {Partial<Omit<bot_guild_config_row, 'guild_id' | 'created_at' | 'updated_at'>>} patch
 * @returns {Promise<bot_guild_config_row>}
 */
export async function bot_guild_config_upsert(

  guild_id: string,
  patch   : Partial<Omit<bot_guild_config_row, 'guild_id' | 'created_at' | 'updated_at'>>,

): Promise<bot_guild_config_row> {

  const { modlog_webhook_url, ...rest_patch } = patch
  const __write: Record<string, unknown> = { guild_id, ...rest_patch }

  if ('modlog_webhook_url' in patch) {
    if (modlog_webhook_url && modlog_webhook_url.length > 0) {
      __write.modlog_webhook_url_ciphertext = encrypt_discord_token(modlog_webhook_url)
      __write.modlog_webhook_url             = null
    } else {
      __write.modlog_webhook_url_ciphertext = null
      __write.modlog_webhook_url             = null
    }
  }

  const { data, error } = await get_supabase()
    .from('bot_guild_configs')
    .upsert(__write, { onConflict: 'guild_id' })
    .select()
    .single()

  if (error) throw error
  return __collapse_row(data as __raw_row)

}

/**
 * @description delete the config row for a Discord guild — used by /logout
 * @param {string} guild_id
 * @returns {Promise<void>}
 */
export async function bot_guild_config_delete(guild_id: string): Promise<void> {

  const { error } = await get_supabase()
    .from('bot_guild_configs')
    .delete()
    .eq('guild_id', guild_id)

  if (error) throw error

}

/**
 * @description soft logout — null out the api_key fields but keep the row, account_id, panels (FK),
 *   and mod log settings. used by the dashboard's Logout button so the user's configuration survives
 *   a "disconnect → reconnect" cycle. to fully wipe the binding the user has to kick the bot from
 *   Discord (no DAL call covers that path).
 * @param {string} guild_id
 * @returns {Promise<void>}
 */
export async function bot_guild_config_clear_key(guild_id: string): Promise<void> {

  const { error } = await get_supabase()
    .from('bot_guild_configs')
    .update({ api_key_hash: null, api_key_ciphertext: null })
    .eq('guild_id', guild_id)

  if (error) throw error

}

/**
 * @description list all guilds bound to a given account — used by dashboard's integrations page
 *   to render the user's connected Discord servers.
 * @param {string} account_id
 * @returns {Promise<bot_guild_config_row[]>}
 */
export async function bot_guild_configs_by_account(account_id: string): Promise<bot_guild_config_row[]> {

  const { data, error } = await get_supabase()
    .from('bot_guild_configs')
    .select('*')
    .eq('account_id', account_id)
    .order('created_at', { ascending: false })

  if (error) throw error
  return ((data as __raw_row[] | null) ?? []).map(__collapse_row)

}

/**
 * @description batch-fetch config rows for a set of Discord guild IDs in ONE query — replaces N+1
 *   per-guild `bot_guild_config_get` lookups. only existing rows are returned; a guild_id absent from
 *   the result is treated as unbound by callers. empty input short-circuits to [].
 * @param {string[]} guild_ids
 * @returns {Promise<bot_guild_config_row[]>}
 */
export async function bot_guild_configs_by_guild_ids(guild_ids: string[]): Promise<bot_guild_config_row[]> {

  if (guild_ids.length === 0) return []

  const { data, error } = await get_supabase()
    .from('bot_guild_configs')
    .select('*')
    .in('guild_id', guild_ids)

  if (error) throw error
  return ((data as __raw_row[] | null) ?? []).map(__collapse_row)

}
