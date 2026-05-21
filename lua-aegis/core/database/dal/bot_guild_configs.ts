import { get_supabase } from '@core/database/supabase'

// - bot_guild_configs DAL — per-Discord-guild config for the lua-aegis-user-bot - \\
// - one row per guild that has run /login. created on /login, updated on /set_panel, removed on /logout. - \\

export interface bot_guild_config_row {
  guild_id           : string
  account_id         : string
  api_key_hash       : string
  project_uuid       : string | null
  manager_role_id    : string | null
  buyer_role_id      : string | null
  panel_channel_id   : string | null
  panel_message_id   : string | null
  panel_title        : string | null
  panel_description  : string | null
  loader_script_text : string | null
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
