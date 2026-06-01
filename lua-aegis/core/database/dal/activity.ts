import { get_supabase }                from '@core/database/supabase'
import type { activity_event_input,
              activity_row }            from '@/models/db'

// - activity DAL — append-only log of successful executions (kind='exec' only) - \\
// - analytics rollup is incremented atomically via postgres function on every exec - \\
// - HWID binding is sourced from users table; activity rows merely reference user_id - \\

/**
 * @description append a successful-exec entry and atomically increment the analytics rollup.
 *   never throws — logging must not break auth flow.
 * @param {activity_event_input} entry
 * @returns {Promise<void>}
 */
export async function activity_log_event(entry: activity_event_input): Promise<void> {

  const __sb  = get_supabase()
  const __day = new Date().toISOString().slice(0, 10)
  const __is_ffa = (entry.metadata as Record<string, unknown> | null)?.ffa === true

  // - raw activity row (fire-and-forget; never blocks exec) - \\
  // - supabase-js builders are lazy thenables — must call .then() to actually send the INSERT - \\
  // - activity is the HOT 24h tier; older rows roll up into analytics + users.total_executions - \\
  const __ins = __sb.from('activity').insert({
    kind        : 'exec',
    project_id  : entry.project_id ?? null,
    script_id   : entry.script_id  ?? null,
    user_id     : entry.user_id    ?? null,
    hwid_hash   : entry.hwid_hash  ?? null,
    ip_hash     : entry.ip_hash    ?? null,
    place_id    : entry.place_id   ?? null,
    executor    : entry.executor   ?? null,
    region      : entry.region     ?? null,
    device      : entry.device     ?? null,
    metadata    : entry.metadata   ?? null,
  })
  void Promise.resolve(__ins).then(res => {
    const { error } = res as { error: { message: string } | null }
    if (error) console.log('[ - ACTIVITY - ] insert failed:', error.message)
  })

  // - bump per-script lifetime exec counter (FFA + whitelisted both count here) - \\
  // - this is the source of truth for the Total Executions dashboard stat - \\
  if (entry.script_id) {
    const __script_rpc = __sb.rpc('script_increment_total_executions', { p_script_id: entry.script_id })
    void Promise.resolve(__script_rpc).then(res => {
      const { error } = res as { error: { message: string } | null }
      if (error) console.log('[ - SCRIPT_COUNTER - ] increment failed:', error.message)
    })
  }

  // - skip analytics rollup if project_id unknown - \\
  if (!entry.project_id) return

  // - atomic upsert via postgres function — no read-modify-write race under concurrency - \\
  const __rpc = __sb.rpc('analytics_increment', {
    p_project_id: entry.project_id,
    p_day       : __day,
    p_is_ffa    : __is_ffa,
    p_script_id : entry.script_id  ?? null,
    p_place_id  : entry.place_id   ?? null,
    p_region    : entry.region     ?? null,
    p_device    : entry.device     ?? null,
    p_executor  : entry.executor   ?? null,
  })
  void Promise.resolve(__rpc).then(res => {
    const { error } = res as { error: { message: string } | null }
    if (error) console.log('[ - ANALYTICS - ] increment failed:', error.message)
    else       console.log('[ - ANALYTICS - ] incremented project:', entry.project_id, 'day:', __day)
  })

}

/**
 * @description recent exec events for a script (dashboard activity feed)
 * @param {string} script_id
 * @param {number} limit
 * @returns {Promise<activity_row[]>}
 */
export async function activity_by_script(

  script_id: string,
  limit    : number = 100,

): Promise<activity_row[]> {

  const { data, error } = await get_supabase()
    .from('activity')
    .select('*')
    .eq('script_id', script_id)
    .order('created_at', { ascending: false })
    .limit(limit)

  if (error) throw error
  return (data as activity_row[]) ?? []

}

/**
 * @description total all-time execution count for a script.
 *   reads `scripts.total_executions` — atomic counter incremented on every exec (FFA + whitelisted).
 *   O(1) lookup; works correctly for FFA-mode scripts that have no users rows.
 * @param {string} script_id
 * @returns {Promise<number>}
 */
export async function activity_exec_count_by_script(script_id: string): Promise<number> {

  const { data, error } = await get_supabase()
    .from('scripts')
    .select('total_executions')
    .eq('id', script_id)
    .maybeSingle()

  if (error) return 0
  return (data as { total_executions: number } | null)?.total_executions ?? 0

}

/**
 * @description count exec rows in the activity (hot tier) table for a single script in the last 24h.
 *   bounded by activity table retention (24h cron in migration 017), so this scans a small slice.
 * @param {string} script_id
 * @returns {Promise<number>}
 */
export async function activity_exec_count_24h_by_script(script_id: string): Promise<number> {

  const __from = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString()

  const { count, error } = await get_supabase()
    .from('activity')
    .select('*', { count: 'exact', head: true })
    .eq('script_id', script_id)
    .eq('kind',      'exec')
    .gte('created_at', __from)

  if (error) return 0
  return count ?? 0

}

/**
 * @description count exec rows in the activity (hot tier) table for a whole project in the last 24h.
 *   the activity table carries a `project_id` column, so this is one count query — no per-script fan-out.
 *   bounded by activity table retention (24h cron in migration 017), so it scans a small slice.
 * @param {string} project_id
 * @returns {Promise<number>}
 */
export async function activity_exec_count_24h_by_project(project_id: string): Promise<number> {

  const __from = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString()

  const { count, error } = await get_supabase()
    .from('activity')
    .select('*', { count: 'exact', head: true })
    .eq('project_id', project_id)
    .eq('kind',       'exec')
    .gte('created_at', __from)

  if (error) return 0
  return count ?? 0

}
