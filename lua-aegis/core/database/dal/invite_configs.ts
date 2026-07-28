import { get_supabase }                 from '@core/database/supabase'
import type { invite_reward_config_row } from '@/models/db'

// - invite_reward_configs DAL (migration 125). one row per project. every function throws on a real DB - \\
// - error; callers treat a null as a non-fatal miss.                                                    - \\

const __table = 'invite_reward_configs'

/**
 * @description fetch a project's invite-reward config. null when the project has never configured one.
 * @param {string} project_id
 * @returns {Promise<invite_reward_config_row | null>}
 */
export async function invite_config_get(project_id: string): Promise<invite_reward_config_row | null> {

  const { data, error } = await get_supabase()
    .from(__table).select('*').eq('project_id', project_id).maybeSingle()
  if (error) throw error
  return (data as invite_reward_config_row | null) ?? null

}

/**
 * @description resolve a config by its public human slug. used by the /invite/<slug> page.
 * @param {string} slug
 * @returns {Promise<invite_reward_config_row | null>}
 */
export async function invite_config_by_slug(slug: string): Promise<invite_reward_config_row | null> {

  const { data, error } = await get_supabase()
    .from(__table).select('*').eq('slug', slug).maybeSingle()
  if (error) throw error
  return (data as invite_reward_config_row | null) ?? null

}

/**
 * @description resolve a config by its opaque slug_token. used by every public invites API call so the
 *   raw project uuid never appears in a URL.
 * @param {string} slug_token
 * @returns {Promise<invite_reward_config_row | null>}
 */
export async function invite_config_by_token(slug_token: string): Promise<invite_reward_config_row | null> {

  const { data, error } = await get_supabase()
    .from(__table).select('*').eq('slug_token', slug_token).maybeSingle()
  if (error) throw error
  return (data as invite_reward_config_row | null) ?? null

}

/**
 * @description upsert a project's config. caller passes only the columns it owns; slug + slug_token are
 *   supplied on first create and left untouched afterwards.
 * @param {string} project_id
 * @param {Partial<Omit<invite_reward_config_row, 'project_id' | 'created_at' | 'updated_at'>>} patch
 * @returns {Promise<invite_reward_config_row>}
 */
export async function invite_config_upsert(

  project_id: string,
  patch     : Partial<Omit<invite_reward_config_row, 'project_id' | 'created_at' | 'updated_at'>>,

): Promise<invite_reward_config_row> {

  const { data, error } = await get_supabase()
    .from(__table)
    .upsert({ project_id, ...patch, updated_at: new Date().toISOString() }, { onConflict: 'project_id' })
    .select()
    .single()
  if (error) throw error
  return data as invite_reward_config_row

}
