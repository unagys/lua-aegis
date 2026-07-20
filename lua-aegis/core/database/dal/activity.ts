import { get_supabase }                from '@core/database/supabase'
import type { activity_event_input,
              activity_row }            from '@/models/db'

// - activity DAL — append-only log of successful executions (kind='exec' only) - \\
// - analytics rollup is incremented atomically via postgres function on every exec - \\
// - HWID binding is sourced from users table; activity rows merely reference user_id - \\

/**
 * @description record one successful execution exactly once in a single database transaction.
 * @param {activity_event_input} entry
 * @returns {Promise<void>}
 */
export async function activity_log_event(entry: activity_event_input): Promise<{
  recorded         : boolean
  reset_id         : string | null
  script_executions: number
  user_executions  : number
}> {

  const __sb     = get_supabase()
  const __is_ffa = (entry.metadata as Record<string, unknown> | null)?.ffa === true
  if (!entry.project_id || !entry.script_id) throw new Error('Execution metrics require project_id and script_id')

  const params = {
    p_execution_key: entry.execution_key,
    p_project_id   : entry.project_id,
    p_script_id    : entry.script_id,
    p_user_id      : entry.user_id   ?? null,
    p_hwid_hash    : entry.hwid_hash ?? null,
    p_ip_hash      : entry.ip_hash   ?? null,
    p_place_id     : entry.place_id  ?? null,
    p_executor     : entry.executor  ?? null,
    p_region       : entry.region    ?? null,
    p_device       : entry.device    ?? null,
    p_metadata     : entry.metadata  ?? null,
    p_is_ffa       : __is_ffa,
  }

  let response = await __sb.rpc('record_execution_metrics', params)
  if (response.error) response = await __sb.rpc('record_execution_metrics', params)
  const { data, error } = response

  if (error) throw error
  const result = (data ?? {}) as Record<string, unknown>
  return {
    recorded         : result.recorded === true,
    reset_id         : typeof result.reset_id === 'string' ? result.reset_id : null,
    script_executions: Number(result.script_executions ?? 0),
    user_executions  : Number(result.user_executions ?? 0),
  }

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

  const { data, error } = await get_supabase().rpc('execution_effective_script_count', { p_script_id: script_id })

  if (error) return 0
  return Number(data ?? 0)

}

/**
 * @description return effective generation counts for many scripts in one database request.
 * @param {string[]} script_ids
 * @returns {Promise<Map<string, number>>}
 */
export async function activity_exec_counts_by_scripts(script_ids: string[]): Promise<Map<string, number>> {

  if (script_ids.length === 0) return new Map()
  const result  = new Map<string, number>()
  const batches = Array.from({ length: Math.ceil(script_ids.length / 500) }, (_, index) =>
    script_ids.slice(index * 500, index * 500 + 500),
  )
  let failed = false

  for (const p_script_ids of batches) {
    const { data, error } = await get_supabase().rpc('execution_effective_script_counts', { p_script_ids })
    if (error) {
      failed = true
      break
    }
    for (const row of (data ?? []) as { script_id: string; executions: number | string }[]) {
      result.set(row.script_id, Number(row.executions))
    }
  }
  if (!failed) return result

  const { data: fallback_rows } = await get_supabase()
    .from('scripts')
    .select('id, total_executions')
    .in('id', script_ids)
  return new Map(((fallback_rows ?? []) as { id: string; total_executions: number }[])
    .map(row => [row.id, Number(row.total_executions ?? 0)]))

}

/**
 * @description count exec rows in the activity (hot tier) table for a single script in the last 24h.
 *   bounded by activity table retention (24h cron in migration 017), so this scans a small slice.
 * @param {string} script_id
 * @returns {Promise<number>}
 */
export async function activity_exec_count_24h_by_script(script_id: string): Promise<number> {

  const { data, error } = await get_supabase().rpc('execution_effective_24h_script_count', { p_script_id: script_id })

  if (error) return 0
  return Number(data ?? 0)

}

/**
 * @description count exec rows in the activity (hot tier) table for a whole project in the last 24h.
 *   the activity table carries a `project_id` column, so this is one count query — no per-script fan-out.
 *   bounded by activity table retention (24h cron in migration 017), so it scans a small slice.
 * @param {string} project_id
 * @returns {Promise<number>}
 */
export async function activity_exec_count_24h_by_project(project_id: string): Promise<number> {

  const { data, error } = await get_supabase().rpc('execution_effective_24h_project_count', { p_project_id: project_id })

  if (error) return 0
  return Number(data ?? 0)

}
