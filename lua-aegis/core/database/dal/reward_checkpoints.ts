import { get_supabase }              from '@core/database/supabase'
import type { reward_checkpoint_row } from '@/models/db'
import {
  checkpoints_cache_get,
  checkpoints_cache_seed,
  checkpoints_cache_invalidate,
} from '@core/cache/reward_cache'

// - reward_checkpoints DAL — ordered chain of checkpoints per reward. position is - \\
// - 1-indexed and UNIQUE per reward_id (partial index in migration 045).            - \\
// -                                                                                  - \\
// - Round 7: `checkpoints_by_reward` + `checkpoint_at_position` + `checkpoint_count`  - \\
// - all read from Redis cache (5min TTL) on hit, fall through to PG on miss. mutating - \\
// - functions (insert/update/delete/reorder) invalidate the per-reward chain cache.    - \\

export type { reward_checkpoint_row }

// !!! READS !!! \\

/**
 * @description fetch a single checkpoint by id
 * @param {string} id
 * @returns {Promise<reward_checkpoint_row | null>}
 */
export async function checkpoint_by_id(id: string): Promise<reward_checkpoint_row | null> {

  const { data, error } = await get_supabase()
    .from('reward_checkpoints')
    .select('*')
    .eq('id', id)
    .maybeSingle()

  if (error) throw error
  return (data as reward_checkpoint_row | null) ?? null

}

/**
 * @description list checkpoints for a reward, ordered by position ascending
 * @param {string} reward_id
 * @returns {Promise<reward_checkpoint_row[]>}
 */
export async function checkpoints_by_reward(reward_id: string): Promise<reward_checkpoint_row[]> {

  // - cache hit: full ordered chain returned with NO PG roundtrip. - \\
  const cached = await checkpoints_cache_get(reward_id)
  if (cached) return cached

  const { data, error } = await get_supabase()
    .from('reward_checkpoints')
    .select('*')
    .eq('reward_id', reward_id)
    .order('position', { ascending: true })

  if (error) throw error
  const rows = (data as reward_checkpoint_row[]) ?? []
  await checkpoints_cache_seed(reward_id, rows)
  return rows

}

/**
 * @description fetch a checkpoint by its 32-hex finish_token — used by the opaque
 *   /ads/callback/<start_token>/<finish_token> route handler. finish_token is generated
 *   per-checkpoint via generate_hex_token() at insert time (~128 bits entropy).
 * @param {string} finish_token
 * @returns {Promise<reward_checkpoint_row | null>}
 */
export async function checkpoint_by_finish_token(finish_token: string): Promise<reward_checkpoint_row | null> {

  const { data, error } = await get_supabase()
    .from('reward_checkpoints')
    .select('*')
    .eq('finish_token', finish_token)
    .maybeSingle()

  if (error) throw error
  return (data as reward_checkpoint_row | null) ?? null

}

/**
 * @description fetch the checkpoint at a specific 1-indexed position in a reward's chain.
 *   used by the public /step/[idx] dispatcher.
 * @param {string} reward_id
 * @param {number} position
 * @returns {Promise<reward_checkpoint_row | null>}
 */
export async function checkpoint_at_position(
  reward_id: string,
  position : number,
): Promise<reward_checkpoint_row | null> {

  // - serve from cached chain when present. typical chain is 1-5 entries — array scan trivial. - \\
  const cached = await checkpoints_cache_get(reward_id)
  if (cached) {
    return cached.find(c => c.position === position) ?? null
  }

  const { data, error } = await get_supabase()
    .from('reward_checkpoints')
    .select('*')
    .eq('reward_id', reward_id)
    .eq('position',  position)
    .maybeSingle()

  if (error) throw error
  return (data as reward_checkpoint_row | null) ?? null

}

/**
 * @description count of checkpoints in a reward — used to detect "all done" at /finish
 * @param {string} reward_id
 * @returns {Promise<number>}
 */
export async function checkpoint_count(reward_id: string): Promise<number> {

  // - serve from cached chain length when present. /finish "all done" check hits this. - \\
  const cached = await checkpoints_cache_get(reward_id)
  if (cached) return cached.length

  const { count, error } = await get_supabase()
    .from('reward_checkpoints')
    .select('id', { count: 'exact', head: true })
    .eq('reward_id', reward_id)

  if (error) throw error
  return count ?? 0

}

/**
 * @description per-checkpoint analytics for the dashboard rewards table. delegates to the
 *   `reward_checkpoint_stats` RPC (migration 068) which computes completed count, canceled count
 *   (from abandoned + stale-in_progress clicks), and avg duration in a single STABLE query.
 *   returns a Map keyed by checkpoint_id for O(1) lookup at shape time. on RPC error returns an
 *   empty Map — caller falls back to zero stats (the original Phase 1 behavior).
 * @param {string} reward_id
 * @returns {Promise<Map<string, { completed: number; canceled: number; avg_time_s: number }>>}
 */
export async function checkpoint_stats_by_reward(
  reward_id: string,
): Promise<Map<string, { completed: number; canceled: number; avg_time_s: number }>> {

  const { data, error } = await get_supabase()
    .rpc('reward_checkpoint_stats', { p_reward_id: reward_id })

  if (error || !data) return new Map()

  const out = new Map<string, { completed: number; canceled: number; avg_time_s: number }>()
  for (const row of data as { checkpoint_id: string; completed: number; canceled: number; avg_time_s: number }[]) {
    out.set(row.checkpoint_id, {
      completed : row.completed  ?? 0,
      canceled  : row.canceled   ?? 0,
      avg_time_s: row.avg_time_s ?? 0,
    })
  }
  return out

}

// !!! WRITES !!! \\

/**
 * @description append a new checkpoint at the next available position.
 *   computes position as MAX(position)+1 within the reward.
 * @param {Omit<reward_checkpoint_row, 'id' | 'position' | 'created_at' | 'updated_at'>} row
 * @returns {Promise<reward_checkpoint_row>}
 */
export async function checkpoint_insert(
  row: Omit<reward_checkpoint_row, 'id' | 'position' | 'created_at' | 'updated_at'>,
): Promise<reward_checkpoint_row> {

  const next_pos = (await checkpoint_count(row.reward_id)) + 1

  const { data, error } = await get_supabase()
    .from('reward_checkpoints')
    .insert({ ...row, position: next_pos })
    .select()
    .single()

  if (error) throw error
  await checkpoints_cache_invalidate(row.reward_id)
  return data as reward_checkpoint_row

}

/**
 * @description partial update of a checkpoint
 * @param {string} id
 * @param {Partial<Omit<reward_checkpoint_row, 'id' | 'reward_id' | 'created_at' | 'updated_at'>>} patch
 * @returns {Promise<reward_checkpoint_row | null>}
 */
export async function checkpoint_update(
  id   : string,
  patch: Partial<Omit<reward_checkpoint_row, 'id' | 'reward_id' | 'created_at' | 'updated_at'>>,
): Promise<reward_checkpoint_row | null> {

  const { data, error } = await get_supabase()
    .from('reward_checkpoints')
    .update(patch)
    .eq('id', id)
    .select()
    .maybeSingle()

  if (error) throw error
  const row = (data as reward_checkpoint_row | null) ?? null
  if (row) await checkpoints_cache_invalidate(row.reward_id)
  return row

}

/**
 * @description delete a checkpoint and renumber subsequent siblings to keep positions contiguous.
 *   the renumber is done in a single supabase update per shifted row — small chain sizes (< 10)
 *   keep this acceptable without an RPC.
 * @param {string} id
 * @returns {Promise<void>}
 */
export async function checkpoint_delete(id: string): Promise<void> {

  const sb     = get_supabase()
  const target = await checkpoint_by_id(id)
  if (!target) return

  const { error: del_err } = await sb
    .from('reward_checkpoints')
    .delete()
    .eq('id', id)
  if (del_err) throw del_err

  // - invalidate cache BEFORE the renumber so checkpoints_by_reward below hits PG and gets fresh - \\
  // - rows (not stale cached pre-delete chain).                                                  - \\
  await checkpoints_cache_invalidate(target.reward_id)

  // - shift down every sibling with position > target.position - \\
  const siblings = await checkpoints_by_reward(target.reward_id)
  for (const sib of siblings) {
    if (sib.position > target.position) {
      const { error: upd_err } = await sb
        .from('reward_checkpoints')
        .update({ position: sib.position - 1 })
        .eq('id', sib.id)
      if (upd_err) throw upd_err
    }
  }

  // - re-invalidate after renumber so subsequent reads pick up shifted positions. - \\
  await checkpoints_cache_invalidate(target.reward_id)

}

/**
 * @description bulk reorder: given an ordered list of checkpoint ids, set each row's position
 *   to its 1-indexed array index. caller must ensure the ids all belong to the same reward
 *   and that the list covers every checkpoint in the chain.
 * @param {string[]} checkpoint_ids
 * @returns {Promise<void>}
 */
export async function checkpoint_reorder(checkpoint_ids: string[]): Promise<void> {

  const sb = get_supabase()
  // - capture reward_id BEFORE updates so we can invalidate even if rows shift around. all       - \\
  // - checkpoints in the list share the same reward_id (caller-enforced precondition).            - \\
  let reward_id_for_invalidate: string | null = null
  if (checkpoint_ids[0]) {
    const first = await checkpoint_by_id(checkpoint_ids[0])
    if (first) reward_id_for_invalidate = first.reward_id
  }

  for (let i = 0; i < checkpoint_ids.length; i++) {
    const { error } = await sb
      .from('reward_checkpoints')
      .update({ position: i + 1 })
      .eq('id', checkpoint_ids[i])
    if (error) throw error
  }

  if (reward_id_for_invalidate) await checkpoints_cache_invalidate(reward_id_for_invalidate)

}

/**
 * @description count checkpoints referencing a credential — used to refuse credential deletion
 *   when any checkpoint still uses it.
 * @param {string} credential_id
 * @returns {Promise<number>}
 */
export async function checkpoint_count_by_credential(credential_id: string): Promise<number> {

  const { count, error } = await get_supabase()
    .from('reward_checkpoints')
    .select('id', { count: 'exact', head: true })
    .eq('credential_id', credential_id)

  if (error) throw error
  return count ?? 0

}
