import { get_supabase }       from '@core/database/supabase'
import type { unused_key_row } from '@/models/db'

// - unused_keys DAL — keys generated but not yet claimed by any user - \\
// - on first successful validate/auth_start, the row is moved (deleted here, inserted into users) - \\

export type { unused_key_row }

/**
 * @description list all unclaimed keys for a project
 * @param {string} project_id
 * @returns {Promise<unused_key_row[]>}
 */
export async function unused_by_project(project_id: string): Promise<unused_key_row[]> {

  const { data, error } = await get_supabase()
    .from('unused_keys')
    .select('*')
    .eq('project_id', project_id)
    .order('created_at', { ascending: false })

  if (error) throw error
  return (data as unused_key_row[]) ?? []

}

/**
 * @description bulk insert unclaimed keys (mass generate / import)
 * @param {Omit<unused_key_row, 'created_at'>[]} rows
 * @returns {Promise<unused_key_row[]>}
 */
export async function unused_insert_batch(
  rows: Omit<unused_key_row, 'created_at'>[],
): Promise<unused_key_row[]> {

  if (!rows.length) return []
  const { data, error } = await get_supabase()
    .from('unused_keys')
    .insert(rows)
    .select()

  if (error) throw error
  return (data as unused_key_row[]) ?? []

}

/**
 * @description fetch a single unclaimed key by value (used during first claim)
 * @param {string} key
 * @param {string} project_id - scope lookup to project to prevent cross-project key reuse
 * @returns {Promise<unused_key_row | null>}
 */
export async function unused_get(
  key       : string,
  project_id: string,
): Promise<unused_key_row | null> {

  const { data, error } = await get_supabase()
    .from('unused_keys')
    .select('*')
    .eq('key',        key)
    .eq('project_id', project_id)
    .maybeSingle()

  if (error) throw error
  return (data as unused_key_row | null) ?? null

}

/**
 * @description fetch unclaimed key by value alone (no project scope; used by Lua flow when project_id unknown until script lookup)
 * @param {string} key
 * @returns {Promise<unused_key_row | null>}
 */
export async function unused_get_by_value(key: string): Promise<unused_key_row | null> {

  const { data, error } = await get_supabase()
    .from('unused_keys')
    .select('*')
    .eq('key', key)
    .maybeSingle()

  if (error) throw error
  return (data as unused_key_row | null) ?? null

}

/**
 * @description delete a key from unused_keys (called after successful migration to users)
 * @param {string} key
 * @returns {Promise<void>}
 */
export async function unused_delete(key: string): Promise<void> {

  const { error } = await get_supabase()
    .from('unused_keys')
    .delete()
    .eq('key', key)

  if (error) throw error

}

/**
 * @description extend key_expire by N days for every non-permanent unclaimed key in a project.
 *   if key was already past expiry, anchor extension to NOW so users get a fresh window.
 * @param {string} project_id
 * @param {number} days
 * @returns {Promise<number>} count of rows updated
 */
export async function unused_extend_expiry_by_project(
  project_id: string,
  days      : number,
): Promise<number> {

  const __now_s = Math.floor(Date.now() / 1000)
  const __delta = days * 86400

  const { data: rows, error: fetch_err } = await get_supabase()
    .from('unused_keys')
    .select('key, key_expire')
    .eq('project_id', project_id)
    .not('key_expire', 'is', null)

  if (fetch_err) throw fetch_err
  if (!rows?.length) return 0

  let __ok = 0
  for (const r of rows as { key: string; key_expire: number }[]) {
    const __base = r.key_expire < __now_s ? __now_s : r.key_expire
    const { error } = await get_supabase()
      .from('unused_keys')
      .update({ key_expire: __base + __delta })
      .eq('key', r.key)
    if (!error) __ok++
  }

  return __ok

}

/**
 * @description count unclaimed keys for a project
 * @param {string} project_id
 * @returns {Promise<number>}
 */
export async function unused_count_by_project(project_id: string): Promise<number> {

  const { count, error } = await get_supabase()
    .from('unused_keys')
    .select('key', { count: 'exact', head: true })
    .eq('project_id', project_id)

  if (error) throw error
  return count ?? 0

}

/**
 * @description count unclaimed keys across every project owned by an account. used to gate the
 *   per-account 1000-key cap on the three insert paths (single generate, mass generate, import).
 *   counts ONLY rows whose owner_id matches — keys created before owner_id existed (null) are
 *   excluded, which is fine because the cap is about preventing the account from filling the table.
 * @param {string} owner_id
 * @returns {Promise<number>}
 */
export async function unused_count_by_owner(owner_id: string): Promise<number> {

  const { count, error } = await get_supabase()
    .from('unused_keys')
    .select('key', { count: 'exact', head: true })
    .eq('owner_id', owner_id)

  if (error) throw error
  return count ?? 0

}
