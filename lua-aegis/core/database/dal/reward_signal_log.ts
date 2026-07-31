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

export interface signal_probe_count {
  probe_id: string
  hits    : number
}

export interface signal_summary {
  window_hours  : number
  rows          : number      // - aggregate rows touched in the window (one per click) - \\
  blocked       : number      // - of those, how many actually blocked (enforce, not shadow) - \\
  probes        : signal_probe_count[]
}

/**
 * @description per-probe trigger counts for one reward over a recent window. only triggered /
 *   verbose rows are ever written, so this reads a naturally small slice; the cap keeps a runaway
 *   reward from pulling an unbounded page into memory.
 * @param {string} reward_id
 * @param {number} window_hours  how far back to look
 * @returns {Promise<signal_summary>}
 */
export async function signal_log_summary(reward_id: string, window_hours: number): Promise<signal_summary> {

  const since_iso = new Date(Date.now() - Math.max(1, window_hours) * 3600_000).toISOString()
  const { data, error } = await get_supabase()
    .from('reward_signal_log')
    .select('triggered_probes, blocked, shadow_mode')
    .eq('reward_id', reward_id)
    .gte('created_at', since_iso)
    .limit(5000)

  if (error) {
    console.log('[ - REWARDS - ] signal_log summary failed', error.message)
    return { window_hours, rows: 0, blocked: 0, probes: [] }
  }

  const rows    = (data ?? []) as { triggered_probes: string[] | null; blocked: boolean; shadow_mode: boolean }[]
  const counts  = new Map<string, number>()
  let   blocked = 0

  for (const r of rows) {
    if (r.blocked && !r.shadow_mode) blocked += 1
    for (const p of r.triggered_probes ?? []) counts.set(p, (counts.get(p) ?? 0) + 1)
  }

  return {
    window_hours,
    rows   : rows.length,
    blocked,
    probes : [...counts.entries()]
      .map(([probe_id, hits]) => ({ probe_id, hits }))
      .sort((a, b) => b.hits - a.hits),
  }

}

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
