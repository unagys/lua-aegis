import { get_supabase }   from '@core/database/supabase'
import type { reward_row } from '@/models/db'
import {
  reward_cache_get_by_slug_token,
  reward_cache_get_by_slug,
  reward_cache_get_by_id,
  reward_cache_seed,
  reward_cache_invalidate,
} from '@core/cache/reward_cache'

// - rewards DAL — one row per reward attached to a project. exactly one row per   - \\
// - project may have active=true (partial UNIQUE index enforces this; switch via   - \\
// - the reward_activate RPC defined in migration 045).                              - \\
// -                                                                                  - \\
// - Round 7: read paths (reward_by_id, reward_by_slug) try Redis cache first         - \\
// - (5-min TTL). PG fallback on miss + auto-seed. mutations (insert/update/delete/    - \\
// - activate) invalidate the cache. graceful when Redis is unavailable — all paths    - \\
// - fall through to PG transparently.                                                  - \\

export type { reward_row }

// !!! READS !!! \\

/**
 * @description fetch a single reward by id
 * @param {string} id
 * @returns {Promise<reward_row | null>}
 */
export async function reward_by_id(id: string): Promise<reward_row | null> {

  // - Redis-first: cache hit returns full row without PG roundtrip. - \\
  const cached = await reward_cache_get_by_id(id)
  if (cached) return cached

  const { data, error } = await get_supabase()
    .from('rewards')
    .select('*')
    .eq('id', id)
    .maybeSingle()

  if (error) throw error
  const row = (data as reward_row | null) ?? null
  if (row) await reward_cache_seed(row)
  return row

}

/**
 * @description fetch a single reward by its 32-hex start_token — used by the opaque
 *   /ads/callback/<start_token>/<finish_token> route handler. start_token is generated
 *   per-reward via generate_hex_token() at insert time (~128 bits entropy).
 * @param {string} start_token
 * @returns {Promise<reward_row | null>}
 */
export async function reward_by_start_token(start_token: string): Promise<reward_row | null> {

  const { data, error } = await get_supabase()
    .from('rewards')
    .select('*')
    .eq('start_token', start_token)
    .maybeSingle()

  if (error) throw error
  return (data as reward_row | null) ?? null

}

/**
 * @description fetch a single reward by human-friendly slug. used by the Next.js page server-
 *   component to resolve /ad-reward/<slug> → slug_token before handing off to the client.
 * @param {string} slug
 * @returns {Promise<reward_row | null>}
 */
export async function reward_by_slug(slug: string): Promise<reward_row | null> {

  const cached = await reward_cache_get_by_slug(slug)
  if (cached) return cached

  const { data, error } = await get_supabase()
    .from('rewards')
    .select('*')
    .eq('slug', slug)
    .maybeSingle()

  if (error) throw error
  const row = (data as reward_row | null) ?? null
  if (row) await reward_cache_seed(row)
  return row

}

/**
 * @description fetch a single reward by the opaque slug_token used in public API URLs
 *   (/api/v3/r/<slug_token>/*). this is the visitor-flow lookup path; cache hit avoids PG so
 *   /b reads stay hot.
 * @param {string} slug_token  32-char hex
 * @returns {Promise<reward_row | null>}
 */
export async function reward_by_slug_token(slug_token: string): Promise<reward_row | null> {

  const cached = await reward_cache_get_by_slug_token(slug_token)
  if (cached) return cached

  const { data, error } = await get_supabase()
    .from('rewards')
    .select('*')
    .eq('slug_token', slug_token)
    .maybeSingle()

  if (error) throw error
  const row = (data as reward_row | null) ?? null
  if (row) await reward_cache_seed(row)
  return row

}

/**
 * @description list all rewards owned by an account
 * @param {string} owner_id
 * @returns {Promise<reward_row[]>}
 */
export async function rewards_by_owner(owner_id: string): Promise<reward_row[]> {

  const { data, error } = await get_supabase()
    .from('rewards')
    .select('*')
    .eq('owner_id', owner_id)
    .order('created_at', { ascending: false })

  if (error) throw error
  return (data as reward_row[]) ?? []

}

/**
 * @description list all rewards attached to a project
 * @param {string} project_id
 * @returns {Promise<reward_row[]>}
 */
export async function rewards_by_project(project_id: string): Promise<reward_row[]> {

  const { data, error } = await get_supabase()
    .from('rewards')
    .select('*')
    .eq('project_id', project_id)
    .order('created_at', { ascending: false })

  if (error) throw error
  return (data as reward_row[]) ?? []

}

// !!! WRITES !!! \\

/**
 * @description insert a new (inactive) reward row
 * @param {Omit<reward_row, 'id' | 'active' | 'created_at' | 'updated_at'>} row
 * @returns {Promise<reward_row>}
 */
export async function reward_insert(
  row: Omit<reward_row, 'id' | 'active' | 'created_at' | 'updated_at'>,
): Promise<reward_row> {

  const { data, error } = await get_supabase()
    .from('rewards')
    .insert(row)
    .select()
    .single()

  if (error) throw error
  return data as reward_row

}

/**
 * @description partial update of a reward row (settings + metadata)
 * @param {string} id
 * @param {Partial<Omit<reward_row, 'id' | 'owner_id' | 'created_at' | 'updated_at'>>} patch
 * @returns {Promise<reward_row | null>}
 */
export async function reward_update(
  id   : string,
  patch: Partial<Omit<reward_row, 'id' | 'owner_id' | 'created_at' | 'updated_at'>>,
): Promise<reward_row | null> {

  // - read old slug first so we can invalidate BOTH old + new slug keys if rename happens. - \\
  const old = await reward_cache_get_by_id(id)

  const { data, error } = await get_supabase()
    .from('rewards')
    .update(patch)
    .eq('id', id)
    .select()
    .maybeSingle()

  if (error) throw error
  const row = (data as reward_row | null) ?? null

  if (row) {
    const slugs_to_invalidate = old?.slug && old.slug !== row.slug ? [old.slug, row.slug] : [row.slug]
    // - slug_token is immutable per row; invalidate the current one to flush any stale TTL entry. - \\
    await reward_cache_invalidate(id, slugs_to_invalidate, [row.slug_token])
    // - seed cache with fresh row so next read picks up the new state. - \\
    await reward_cache_seed(row)
  }
  return row

}

/**
 * @description delete a reward (cascades to checkpoints + clicks + completions + blacklist)
 * @param {string} id
 * @returns {Promise<void>}
 */
export async function reward_delete(id: string): Promise<void> {

  // - capture slug + slug_token BEFORE delete so we can invalidate both keyspaces. - \\
  const old = await reward_cache_get_by_id(id)

  const { error } = await get_supabase()
    .from('rewards')
    .delete()
    .eq('id', id)

  if (error) throw error
  await reward_cache_invalidate(
    id,
    old?.slug       ? [old.slug]       : [],
    old?.slug_token ? [old.slug_token] : [],
  )

}

/**
 * @description atomic switch: deactivate sibling rewards in the same project then activate
 *   the target. delegates to the reward_activate(p_reward_id uuid) Postgres function
 *   defined in migration 045 so the two updates round-trip as one transaction.
 * @param {string} reward_id
 * @returns {Promise<reward_row | null>}
 */
export async function reward_activate(reward_id: string): Promise<reward_row | null> {

  const { data, error } = await get_supabase()
    .rpc('reward_activate', { p_reward_id: reward_id })

  if (error) throw error
  // - rpc returns a single composite row matching reward_row - \\
  const row = (data as reward_row | null) ?? null

  // - activation flips `active` on this reward AND its siblings; invalidate the targeted row's     - \\
  // - cache + reseed. siblings within same project share owner so are unlikely to be visitor-facing - \\
  // - at the same time, but they may be cached from owner dashboard reads; their TTL will expire.    - \\
  if (row) {
    await reward_cache_invalidate(row.id, [row.slug], [row.slug_token])
    await reward_cache_seed(row)
  }
  return row

}
