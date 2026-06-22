import { get_supabase }              from '@core/database/supabase'
import type { reward_completion_row } from '@/models/db'

// - reward_completions DAL — one row per (click_id, checkpoint_id). UNIQUE index in - \\
// - migration 046 makes duplicates a constraint violation, which is what we want.    - \\

export type { reward_completion_row }

// !!! READS !!! \\

/**
 * @description list completions for a click, ordered by verification time ascending
 * @param {string} click_id
 * @returns {Promise<reward_completion_row[]>}
 */
export async function completions_by_click(click_id: string): Promise<reward_completion_row[]> {

  const { data, error } = await get_supabase()
    .from('reward_completions')
    .select('*')
    .eq('click_id', click_id)
    .order('verified_at', { ascending: true })

  if (error) throw error
  return (data as reward_completion_row[]) ?? []

}

/**
 * @description count completions for a click — compared against checkpoint_count to detect "all done"
 * @param {string} click_id
 * @returns {Promise<number>}
 */
export async function completion_count_by_click(click_id: string): Promise<number> {

  const { count, error } = await get_supabase()
    .from('reward_completions')
    .select('id', { count: 'exact', head: true })
    .eq('click_id', click_id)

  if (error) throw error
  return count ?? 0

}

/**
 * @description does a completion row already exist for this exact (click, checkpoint) pair? a
 *   present row is provider-grade proof the checkpoint was already cleared — it is ONLY ever
 *   written after a passing verify — so the callback can short-circuit to idempotent PASS on a
 *   refresh / provider double-fire instead of re-running a now-burned one-shot provider verify.
 *   head-only count keyed on the UNIQUE(click_id, checkpoint_id) index (migration 046) — no rows.
 * @param {string} click_id
 * @param {string} checkpoint_id
 * @returns {Promise<boolean>}
 */
export async function completion_exists(click_id: string, checkpoint_id: string): Promise<boolean> {

  const { count, error } = await get_supabase()
    .from('reward_completions')
    .select('id', { count: 'exact', head: true })
    .eq('click_id',     click_id)
    .eq('checkpoint_id', checkpoint_id)

  if (error) throw error
  return (count ?? 0) > 0

}

// !!! WRITES !!! \\

/**
 * @description record a verified checkpoint pass. UNIQUE(click_id, checkpoint_id) makes
 *   duplicates a constraint violation — callers should treat the duplicate as idempotent success.
 * @param {Omit<reward_completion_row, 'id' | 'verified_at'>} row
 * @returns {Promise<reward_completion_row>}
 */
export async function completion_insert(
  row: Omit<reward_completion_row, 'id' | 'verified_at'>,
): Promise<reward_completion_row> {

  const { data, error } = await get_supabase()
    .from('reward_completions')
    .insert(row)
    .select()
    .single()

  if (error) throw error
  return data as reward_completion_row

}
