import { get_supabase } from '@core/database/supabase'

// - bot_guild_panels DAL — multi-panel-per-guild: each row is one linked project + one channel. - \\
// - panels are CREATED by the lua-aegis-user-bot via /set_panel (which posts the embed message    - \\
// - and writes channel_id + message_id). dashboard can EDIT inline (title/description/roles/loader)  - \\
// - and DELETE (removes the row + embed message). dashboard does NOT create panels — that's bot-only. - \\

export interface bot_guild_panel_row {
  id                            : string
  guild_id                      : string
  channel_id                    : string
  message_id                    : string | null
  project_uuid                  : string | null
  manager_role_id               : string | null
  buyer_role_id                 : string | null
  panel_title                   : string | null
  panel_description             : string | null
  loader_script_text            : string | null
  auto_role_sync                 : boolean        // - whitelist → grant buyer_role_id, unwhitelist → remove it (migration 105) - \\
  auto_unwhitelist_expired_keys : boolean
  created_at                     : string
  updated_at                     : string
}

export interface bot_guild_panel_patch {
  manager_role_id                ?: string | null
  buyer_role_id                  ?: string | null
  panel_title                    ?: string | null
  panel_description              ?: string | null
  loader_script_text             ?: string | null
  auto_role_sync                 ?: boolean
  auto_unwhitelist_expired_keys ?: boolean
}

export interface bot_guild_panel_target {
  guild_id  : string
  channel_id: string
}

/**
 * @description resolve the newest valid Discord panel target for a project. updated_at wins first and
 *   the panel id breaks timestamp ties so every caller selects the same target.
 * @param {string} project_uuid
 * @returns {Promise<bot_guild_panel_target | null>}
 */
export async function bot_guild_panel_target_for_project(project_uuid: string): Promise<bot_guild_panel_target | null> {

  const { data, error } = await get_supabase()
    .from('bot_guild_panels')
    .select('guild_id, channel_id')
    .eq('project_uuid', project_uuid)
    .neq('guild_id', '')
    .neq('channel_id', '')
    .order('updated_at', { ascending: false })
    .order('id', { ascending: false })
    .limit(1)
    .maybeSingle()

  if (error) throw error
  const target = data as { guild_id?: string | null; channel_id?: string | null } | null
  if (!target?.guild_id?.trim() || !target.channel_id?.trim()) return null
  return { guild_id: target.guild_id, channel_id: target.channel_id }

}

/**
 * @description list every panel for a guild — used by Manage page to render one card per linked project.
 *   ordered by created_at so the oldest panel shows first (stable order across edits).
 * @param {string} guild_id
 * @returns {Promise<bot_guild_panel_row[]>}
 */
export async function bot_guild_panels_for_guild(guild_id: string): Promise<bot_guild_panel_row[]> {

  const { data, error } = await get_supabase()
    .from('bot_guild_panels')
    .select('*')
    .eq('guild_id', guild_id)
    .order('created_at', { ascending: true })

  if (error) throw error
  return (data as bot_guild_panel_row[] | null) ?? []

}

/**
 * @description fetch a single panel by id — used by PATCH/DELETE endpoints to verify the panel belongs
 *   to the calling user's guild before mutating.
 * @param {string} panel_id
 * @returns {Promise<bot_guild_panel_row | null>}
 */
export async function bot_guild_panel_get(panel_id: string): Promise<bot_guild_panel_row | null> {

  const { data, error } = await get_supabase()
    .from('bot_guild_panels')
    .select('*')
    .eq('id', panel_id)
    .maybeSingle()

  if (error) throw error
  return (data as bot_guild_panel_row | null) ?? null

}

/**
 * @description update editable fields of a panel — title/description/roles/loader. caller has already
 *   verified guild ownership. updated_at is set server-side via trigger or here for clarity.
 * @param {string} panel_id
 * @param {bot_guild_panel_patch} patch
 * @returns {Promise<bot_guild_panel_row>}
 */
export async function bot_guild_panel_update(panel_id: string, patch: bot_guild_panel_patch): Promise<bot_guild_panel_row> {

  const { data, error } = await get_supabase()
    .from('bot_guild_panels')
    .update({ ...patch, updated_at: new Date().toISOString() })
    .eq('id', panel_id)
    .select()
    .single()

  if (error) throw error
  return data as bot_guild_panel_row

}

/**
 * @description remove a panel row — does NOT delete the Discord message itself. caller must
 *   coordinate message deletion via Discord API (best-effort, race conditions tolerated).
 * @param {string} panel_id
 * @returns {Promise<void>}
 */
export async function bot_guild_panel_delete(panel_id: string): Promise<void> {

  const { error } = await get_supabase()
    .from('bot_guild_panels')
    .delete()
    .eq('id', panel_id)

  if (error) throw error

}
