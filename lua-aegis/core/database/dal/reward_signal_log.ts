import { get_supabase }                from '@core/database/supabase'
import type { reward_signal_log_row,
              reward_signal_mode }      from '@/models/db'

// - reward_signal_log DAL — AGGREGATE schema. ONE row per click_token across the whole flow.       - \\
// - subsequent callbacks on different checkpoints MERGE into the existing row (probe union, MAX     - \\
// - score, OR blocked, COALESCE block_reason) via the signal_log_upsert RPC added in migration 071.  - \\
// -                                                                                                   - \\
// - per-probe debug evidence in verbose mode goes to console.log (Vercel observability) instead of    - \\
// - this table. that keeps DB writes near-zero for clean traffic and bounded for blocked traffic.      - \\

export type { reward_signal_log_row, reward_signal_mode }

/**
 * @description insert-or-merge one aggregate signal-log row per click_token. fire-and-forget —
 *   errors logged but not thrown so signal logging never blocks the visitor flow.
 *
 *   Calls the `signal_log_upsert` Postgres RPC (migration 071) which expresses ON CONFLICT
 *   (click_token) DO UPDATE with merge semantics that supabase-js can't model directly:
 *     - triggered_probes → array union (deduped)
 *     - total_score      → MAX
 *     - blocked          → OR
 *     - block_reason     → COALESCE (first non-null wins)
 *     - shadow_mode      → AND (only stays true if every callback was in shadow mode)
 *     - checkpoint_id    → COALESCE (first checkpoint that triggered; informational only)
 *
 *   Net effect: a click with N checkpoint callbacks produces exactly 1 row, not N.
 * @param {Omit<reward_signal_log_row, 'id' | 'created_at'>} row
 * @returns {Promise<void>}
 */
export async function signal_log_insert_one(
  row: Omit<reward_signal_log_row, 'id' | 'created_at'>,
): Promise<void> {

  const { error } = await get_supabase().rpc('signal_log_upsert', {
    p_reward_id       : row.reward_id        ?? null,
    p_click_token     : row.click_token      ?? null,
    p_checkpoint_id   : row.checkpoint_id    ?? null,
    p_shadow_mode     : row.shadow_mode,
    p_triggered_probes: row.triggered_probes ?? [],
    p_total_score     : row.total_score,
    p_blocked         : row.blocked,
    p_block_reason    : row.block_reason     ?? null,
  })
  if (error) console.log('[ - REWARDS - ] signal_log upsert failed', error.message)

}

/**
 * @description purge reward_signal_log rows older than `days_to_keep`. called by pg_cron (see
 *   migration 060_rewards_cost_round2.sql). 14-day retention; rows are aggregate-per-callback
 *   so volume is bounded to the count of blocked-or-triggered clicks.
 * @param {number} days_to_keep  rows newer than now() - <days_to_keep> days are kept
 * @returns {Promise<number>}    count of deleted rows
 */
export async function signal_log_purge_old(days_to_keep: number): Promise<number> {

  if (days_to_keep <= 0) return 0
  const cutoff_iso = new Date(Date.now() - days_to_keep * 86400_000).toISOString()
  const { error, count } = await get_supabase()
    .from('reward_signal_log')
    .delete({ count: 'exact' })
    .lt('created_at', cutoff_iso)
  if (error) throw error
  return count ?? 0

}
