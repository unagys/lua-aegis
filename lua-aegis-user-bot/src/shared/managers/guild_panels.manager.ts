import { get_supabase } from '@integrations/db/supabase'

// - bot_guild_panels manager — per-panel rows so a single guild can run many concurrent panels.    - \\
// -  one row per /set_panel invocation, keyed by uuid `id`. each panel binds:                       - \\
// -    channel_id          → where the panel message lives (target for the buyer-facing buttons)    - \\
// -    project_uuid        → which dashboard project this panel manages                              - \\
// -    manager_role_id     → role that gates /whitelist /view_session etc. on this project           - \\
// -    buyer_role_id       → role assigned by the panel's "Get Role" button                          - \\
// -    loader_script_text  → uploaded loader source served by "Get Script" (concat with script_key) - \\
// -    panel_title / desc  → custom heading + description rendered in the panel message              - \\
// -    message_id          → set after the message is posted, used for future edit / delete flows    - \\
// - matches the migration 024 schema. row inserts go through panel_create; message_id is patched     - \\
// -  in via panel_set_message_id once the channel POST returns.                                      - \\

const __collection = 'bot_guild_panels'

export interface bot_guild_panel {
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
  auto_role_sync                : boolean        // - whitelist → grant buyer_role_id, unwhitelist → remove it (migration 105) - \\
  auto_unwhitelist_expired_keys : boolean
  created_at                    : string
  updated_at                    : string
}

export interface panel_create_input {
  guild_id           : string
  channel_id         : string
  project_uuid       : string
  manager_role_id    : string
  buyer_role_id      : string
  panel_title        : string | null
  panel_description  : string | null
  loader_script_text : string
}

const __select_cols = 'id, guild_id, channel_id, message_id, project_uuid, manager_role_id, buyer_role_id, panel_title, panel_description, loader_script_text, auto_role_sync, auto_unwhitelist_expired_keys, created_at, updated_at'

/**
 * @description fetch a single panel row by its uuid id. returns null when the panel doesn't exist
 *   or has been deleted (cascades on guild logout).
 * @param {string} panel_id
 * @returns {Promise<bot_guild_panel | null>}
 */
export async function panel_get(panel_id: string): Promise<bot_guild_panel | null> {

  const { data, error } = await get_supabase()
    .from(__collection)
    .select(__select_cols)
    .eq('id', panel_id)
    .maybeSingle()

  if (error) throw error
  return (data as bot_guild_panel | null) ?? null

}

/**
 * @description list every panel registered to a guild, newest first. drives the project-resolver
 *   filter (only show projects that are bound to ≥1 panel).
 * @param {string} guild_id
 * @returns {Promise<bot_guild_panel[]>}
 */
export async function panels_list_for_guild(guild_id: string): Promise<bot_guild_panel[]> {

  const { data, error } = await get_supabase()
    .from(__collection)
    .select(__select_cols)
    .eq('guild_id', guild_id)
    .order('created_at', { ascending: false })

  if (error) throw error
  return (data as bot_guild_panel[] | null) ?? []

}

/**
 * @description list panels in a guild that map to a specific project. used by manager-role gating
 *   (invoker holds any panel's manager_role_id for this project_uuid → allow).
 * @param {string} guild_id
 * @param {string} project_uuid
 * @returns {Promise<bot_guild_panel[]>}
 */
export async function panels_for_project(

  guild_id    : string,
  project_uuid: string,

): Promise<bot_guild_panel[]> {

  const { data, error } = await get_supabase()
    .from(__collection)
    .select(__select_cols)
    .eq('guild_id', guild_id)
    .eq('project_uuid', project_uuid)

  if (error) throw error
  return (data as bot_guild_panel[] | null) ?? []

}

/**
 * @description list panels that opted into automatic expired-key unwhitelist cleanup.
 * @returns {Promise<bot_guild_panel[]>}
 */
export async function panels_with_auto_unwhitelist(): Promise<bot_guild_panel[]> {

  const { data, error } = await get_supabase()
    .from(__collection)
    .select(__select_cols)
    .eq('auto_unwhitelist_expired_keys', true)
    .not('project_uuid', 'is', null)

  if (error) throw error
  return (data as bot_guild_panel[] | null) ?? []

}

/**
 * @description insert a new panel row. message_id stays null until the panel message is posted to
 *   Discord — call panel_set_message_id afterwards to fill it in.
 * @param {panel_create_input} input
 * @returns {Promise<bot_guild_panel>}
 */
export async function panel_create(input: panel_create_input): Promise<bot_guild_panel> {

  const { data, error } = await get_supabase()
    .from(__collection)
    .insert({
      guild_id           : input.guild_id,
      channel_id         : input.channel_id,
      project_uuid       : input.project_uuid,
      manager_role_id    : input.manager_role_id,
      buyer_role_id      : input.buyer_role_id,
      panel_title        : input.panel_title,
      panel_description  : input.panel_description,
      loader_script_text : input.loader_script_text,
    })
    .select(__select_cols)
    .single()

  if (error) throw error
  return data as bot_guild_panel

}

/**
 * @description patch the message_id on an existing panel row after the channel POST returns.
 *   non-fatal if the row was deleted between create + patch (returns null).
 * @param {string} panel_id
 * @param {string} message_id
 * @returns {Promise<bot_guild_panel | null>}
 */
export async function panel_set_message_id(

  panel_id  : string,
  message_id: string,

): Promise<bot_guild_panel | null> {

  const { data, error } = await get_supabase()
    .from(__collection)
    .update({ message_id })
    .eq('id', panel_id)
    .select(__select_cols)
    .maybeSingle()

  if (error) throw error
  return (data as bot_guild_panel | null) ?? null

}

/**
 * @description delete a panel row (admin teardown). guild_id is required as a scoping check so a
 *   forged panel_id from a different guild can't drop someone else's panel.
 * @param {string} panel_id
 * @param {string} guild_id
 * @returns {Promise<boolean>} true when a row was removed
 */
export async function panel_delete(panel_id: string, guild_id: string): Promise<boolean> {

  const { error, count } = await get_supabase()
    .from(__collection)
    .delete({ count: 'exact' })
    .eq('id', panel_id)
    .eq('guild_id', guild_id)

  if (error) throw error
  return (count ?? 0) > 0

}
