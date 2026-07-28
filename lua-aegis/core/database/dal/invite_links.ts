import { get_supabase }        from '@core/database/supabase'
import type { invite_link_row } from '@/models/db'

// - invite_links DAL (migration 125). maps a personal Discord invite code back to the owner who made   - \\
// - it, so the user-bot's join-diff can resolve who invited whom. one active link per (project, owner). - \\

const __table = 'invite_links'

/**
 * @description the owner's existing personal invite link for a project, if any.
 * @param {string} project_id
 * @param {string} owner_discord_id
 * @returns {Promise<invite_link_row | null>}
 */
export async function invite_link_get(project_id: string, owner_discord_id: string): Promise<invite_link_row | null> {

  const { data, error } = await get_supabase()
    .from(__table).select('*')
    .eq('project_id', project_id).eq('owner_discord_id', owner_discord_id)
    .maybeSingle()
  if (error) throw error
  return (data as invite_link_row | null) ?? null

}

/**
 * @description resolve the owner + project behind a used invite code. null when the code is unknown.
 * @param {string} invite_code
 * @returns {Promise<invite_link_row | null>}
 */
export async function invite_link_by_code(invite_code: string): Promise<invite_link_row | null> {

  const { data, error } = await get_supabase()
    .from(__table).select('*').eq('invite_code', invite_code).maybeSingle()
  if (error) throw error
  return (data as invite_link_row | null) ?? null

}

/**
 * @description persist a freshly-created personal invite. invite_code is the PK; a re-create for the
 *   same (project, owner) replaces the stored code.
 * @param {invite_link_row} row
 * @returns {Promise<void>}
 */
export async function invite_link_upsert(row: {
  invite_code     : string
  project_id      : string
  guild_id        : string
  owner_discord_id: string
}): Promise<void> {

  const sb = get_supabase()
  // - drop any stale link for this (project, owner) first — the unique constraint would otherwise reject - \\
  // - a new code. best-effort; the insert is the authoritative step.                                     - \\
  await sb.from(__table).delete()
    .eq('project_id', row.project_id).eq('owner_discord_id', row.owner_discord_id)
    .neq('invite_code', row.invite_code)

  const { error } = await sb.from(__table)
    .upsert(row, { onConflict: 'invite_code' })
  if (error) throw error

}
