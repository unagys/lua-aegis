import { get_supabase } from '@core/database/supabase'

// - bot_guild_configs DAL — per-Discord-guild config for the lua-aegis-user-bot - \\
// - one row per guild that has run /login. created on /login, updated on /set_panel, removed on /logout. - \\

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
  modlog_webhook_url : string | null                 // - migration `add_modlog_webhook_url` - \\
  mod_log_channel_id : string | null                 // - migration 085 - \\
  created_at         : string
  updated_at         : string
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
  return (data as bot_guild_config_row | null) ?? null

}

/**
 * @description upsert the config row for a Discord guild — used by /login (account_id + api_key_hash)
 *   and by /set_panel (panel + role + project + loader fields). caller passes only the fields it owns.
 * @param {string} guild_id
 * @param {Partial<Omit<bot_guild_config_row, 'guild_id' | 'created_at' | 'updated_at'>>} patch
 * @returns {Promise<bot_guild_config_row>}
 */
export async function bot_guild_config_upsert(

  guild_id: string,
  patch   : Partial<Omit<bot_guild_config_row, 'guild_id' | 'created_at' | 'updated_at'>>,

): Promise<bot_guild_config_row> {

  const { data, error } = await get_supabase()
    .from('bot_guild_configs')
    .upsert({ guild_id, ...patch }, { onConflict: 'guild_id' })
    .select()
    .single()

  if (error) throw error
  return data as bot_guild_config_row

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
  return (data as bot_guild_config_row[] | null) ?? []

}
