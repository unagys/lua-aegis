import { get_supabase }       from '@core/database/supabase'

// - reward_analytics_daily DAL — read-side of the nightly rollup (migration 052). dashboard - \\
// - calls analytics_daily_in_window() to skip the live aggregation over reward_clicks for     - \\
// - everything older than today; today's row doesn't exist yet (rollup runs at midnight UTC),   - \\
// - so the controller blends rollup data + a live "today" computation.                           - \\

export interface reward_analytics_daily_row {
  reward_id         : string
  date              : string                          // - YYYY-MM-DD - \\
  registered_visitor: number
  total_completed   : number
  canceled          : number
  blacklisted       : number
  top_regions      ?: { region: string; count: number }[] | null
  tab_type         ?: { name: string;   value: number }[] | null
  vpn_status       ?: { name: string;   value: number }[] | null
  top_browser      ?: { name: string;   value: number }[] | null
}

/**
 * @description read rollup rows for a set of rewards over the last N days. omits today by
 *   design — today's row doesn't exist until the next rollup tick.
 * @param {string[]} reward_ids
 * @param {number}   days
 * @returns {Promise<reward_analytics_daily_row[]>}
 */
export async function analytics_daily_in_window(
  reward_ids: string[],
  days      : number,
): Promise<reward_analytics_daily_row[]> {

  if (!reward_ids.length) return []

  const cutoff = new Date(Date.now() - days * 86400_000).toISOString().slice(0, 10)
  const { data, error } = await get_supabase()
    .from('reward_analytics_daily')
    .select('*')
    .in('reward_id', reward_ids)
    .gte('date', cutoff)
    .order('date', { ascending: true })

  if (error) throw error
  return (data as reward_analytics_daily_row[]) ?? []

}

/**
 * @description fire-and-forget rollup trigger. calls the Postgres function defined in
 *   migration 052. used by the analytics-rollup cron route.
 * @param {string} [for_date] - YYYY-MM-DD; defaults to yesterday (UTC)
 * @returns {Promise<number>} rows updated
 */
export async function analytics_run_rollup(for_date?: string): Promise<number> {

  const { data, error } = await get_supabase()
    .rpc('rollup_reward_analytics_daily', for_date ? { p_date: for_date } : {})
  if (error) throw error
  return (data as number) ?? 0

}
