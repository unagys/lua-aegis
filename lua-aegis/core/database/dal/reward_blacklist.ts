import { get_supabase }                                    from '@core/database/supabase'
import type { reward_blacklist_row, reward_blacklist_kind } from '@/models/db'
import {
  blacklist_cache_check,
  blacklist_cache_seed,
  blacklist_cache_invalidate,
} from '@core/cache/reward_cache'

// - reward_blacklist DAL — per-reward bans applied at /api/v3/r/* before a key is issued. - \\
// - separate from project_banned_hwids (migration 037) which gates script execution.       - \\
// -                                                                                          - \\
// - Round 7: `blacklist_check` is called 3× per /start (visitor, ip, discord). cache the      - \\
// - active value set per (reward, kind) in Redis with 60s TTL — SISMEMBER becomes sub-ms.     - \\
// - mutations (insert/delete) invalidate the affected (reward, kind) cache. permanent vs      - \\
// - expires_at-bounded entries handled together via TTL refresh on next read.                 - \\

export type { reward_blacklist_row, reward_blacklist_kind }

// !!! READS !!! \\

/**
 * @description list blacklist entries for a reward
 * @param {string} reward_id
 * @returns {Promise<reward_blacklist_row[]>}
 */
export async function blacklist_by_reward(reward_id: string): Promise<reward_blacklist_row[]> {

  const { data, error } = await get_supabase()
    .from('reward_blacklist')
    .select('*')
    .eq('reward_id', reward_id)
    .order('created_at', { ascending: false })

  if (error) throw error
  return (data as reward_blacklist_row[]) ?? []

}

/**
 * @description check whether a (kind, value) is currently blacklisted for a reward.
 *   excludes entries with expires_at in the past.
 * @param {string} reward_id
 * @param {reward_blacklist_kind} kind
 * @param {string} value
 * @returns {Promise<boolean>}
 */
export async function blacklist_check(
  reward_id: string,
  kind     : reward_blacklist_kind,
  value    : string,
): Promise<boolean> {

  // - Redis-first: SISMEMBER on the cached active-values set. - \\
  const cached = await blacklist_cache_check(reward_id, kind, value)
  if (cached !== null) return cached

  // - cache miss: load the active value set + seed cache + return membership for this value. - \\
  const now_iso = new Date().toISOString()
  const { data, error } = await get_supabase()
    .from('reward_blacklist')
    .select('value, expires_at')
    .eq('reward_id', reward_id)
    .eq('kind',      kind)

  if (error) throw error
  const rows           = (data as { value: string; expires_at: string | null }[]) ?? []
  const active_values  = rows
    .filter(r => r.expires_at == null || r.expires_at > now_iso)
    .map(r => r.value)

  await blacklist_cache_seed(reward_id, kind, active_values)
  return active_values.includes(value)

}

/**
 * @description fetch the active blacklist entry for (reward_id, kind, value) so the visitor can be
 *   shown the ban reason + remaining hours. uncached — only hit on a confirmed block.
 * @param {string} reward_id
 * @param {reward_blacklist_kind} kind
 * @param {string} value
 * @returns {Promise<{ reason: string | null; expires_at: string | null } | null>}
 */
export async function blacklist_active_entry(
  reward_id: string,
  kind     : reward_blacklist_kind,
  value    : string,
): Promise<{ reason: string | null; expires_at: string | null } | null> {

  const now_iso = new Date().toISOString()
  const { data, error } = await get_supabase()
    .from('reward_blacklist')
    .select('reason, expires_at')
    .eq('reward_id', reward_id)
    .eq('kind',      kind)
    .eq('value',     value)
    .limit(1)

  if (error) throw error
  const row = (data as { reason: string | null; expires_at: string | null }[] | null)?.[0]
  if (!row) return null
  if (row.expires_at != null && row.expires_at <= now_iso) return null
  return { reason: row.reason ?? null, expires_at: row.expires_at ?? null }

}

// !!! WRITES !!! \\

/**
 * @description add a blacklist entry. unique on (reward_id, kind, value) — duplicates throw.
 * @param {Omit<reward_blacklist_row, 'id' | 'created_at'>} row
 * @returns {Promise<reward_blacklist_row>}
 */
export async function blacklist_insert(
  row: Omit<reward_blacklist_row, 'id' | 'created_at'>,
): Promise<reward_blacklist_row> {

  const { data, error } = await get_supabase()
    .from('reward_blacklist')
    .insert(row)
    .select()
    .single()

  if (error) throw error
  // - invalidate so next blacklist_check rebuilds the set with the new entry. - \\
  await blacklist_cache_invalidate(row.reward_id, row.kind)
  return data as reward_blacklist_row

}

/**
 * @description upsert a blacklist entry on (reward_id, kind, value). unlike blacklist_insert this
 *   refreshes an existing row (e.g. extends expires_at on a repeat offender) instead of throwing on
 *   the unique conflict. used by the ad-reward velocity gate where the same visitor can re-trip the
 *   floor after a prior temporary ban has lapsed.
 * @param {Omit<reward_blacklist_row, 'id' | 'created_at'>} row
 * @returns {Promise<reward_blacklist_row>}
 */
export async function blacklist_upsert(
  row: Omit<reward_blacklist_row, 'id' | 'created_at'>,
): Promise<reward_blacklist_row> {

  const { data, error } = await get_supabase()
    .from('reward_blacklist')
    .upsert(row, { onConflict: 'reward_id,kind,value' })
    .select()
    .single()

  if (error) throw error
  // - invalidate so next blacklist_check rebuilds the set with the refreshed entry. - \\
  await blacklist_cache_invalidate(row.reward_id, row.kind)
  return data as reward_blacklist_row

}

/**
 * @description remove a blacklist entry by id
 * @param {string} id
 * @returns {Promise<void>}
 */
export async function blacklist_delete(id: string): Promise<void> {

  // - capture (reward_id, kind) BEFORE delete so we can invalidate the right cache key. - \\
  const sb        = get_supabase()
  const { data: __pre } = await sb
    .from('reward_blacklist')
    .select('reward_id, kind')
    .eq('id', id)
    .maybeSingle()

  const { error } = await sb
    .from('reward_blacklist')
    .delete()
    .eq('id', id)

  if (error) throw error
  if (__pre) {
    await blacklist_cache_invalidate(
      __pre.reward_id as string,
      __pre.kind      as reward_blacklist_kind,
    )
  }

}
