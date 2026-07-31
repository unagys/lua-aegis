import { get_supabase } from '@core/database/supabase'
import * as dbg_cache   from '@core/cache/loader_debug_cache'

// - loader daily-debug DAL. one telemetry beacon per prod-user per WIB day (see migration 127). the   - \\
// - loader POSTs /api/v9/dbg once, post-handoff, when /init returned __daily_debug=true; the server    - \\
// - decides eligibility here so the client stays dumb. all writes go through the service-role client.  - \\

// - the perf-split fields (migration 132). all nullable: an older loader build sends none of them, so - \\
// - every aggregate must skip null rows instead of treating them as zero.                             - \\
export interface debug_beacon_perf {
  loader_s    : number | null                  // - seconds to handoff, i.e. before the customer script ran - \\
  fps_post_min: number | null
  fps_post_avg: number | null
  phases      : Record<string, number> | null  // - phase label -> milliseconds - \\
}

export interface debug_beacon_row extends debug_beacon_perf {
  id          : string
  day         : string
  subject_key : string
  session_id  : string
  project_id  : string | null
  script_id   : string | null
  user_id     : string | null
  executor    : string
  load_s      : number
  fps_min     : number | null
  fps_avg     : number | null
  script_name : string | null
  created_at  : string
}

export interface debug_beacon_input extends debug_beacon_perf {
  day         : string
  subject_key : string
  session_id  : string
  project_id  : string | null
  script_id   : string | null
  user_id     : string | null
  executor    : string
  load_s      : number
  fps_min     : number | null
  fps_avg     : number | null
  script_name : string | null
}


/**
 * @description the WIB (Asia/Jakarta) calendar day as `YYYY-MM-DD`. all daily-debug dedup + the 08:00
 *   report window key off this so a beacon, its /init eligibility check, and the report agree on "today".
 * @param {Date} [at] - instant to resolve; defaults to now.
 * @returns {string}
 */
export function wib_day(at: Date = new Date()): string {

  // - en-CA gives ISO YYYY-MM-DD; the timeZone shifts the instant into Asia/Jakarta first. - \\
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta' }).format(at)

}

/**
 * @description true when a beacon already exists for this subject on the given WIB day. the /init flag
 *   is set only when this returns false, so each subject beacons at most once per day.
 * @param {string} subject_key - stable per-user (or per FFA device) key.
 * @param {string} day - WIB `YYYY-MM-DD`.
 * @returns {Promise<boolean>}
 */
export async function debug_beacon_exists_today(subject_key: string, day: string): Promise<boolean> {

  const { data, error } = await get_supabase()
    .from('loader_debug_daily')
    .select('id')
    .eq('day', day)
    .eq('subject_key', subject_key)
    .maybeSingle()

  if (error) throw error
  return data != null

}

/**
 * @description whether /v9/auth_init should arm the post-handoff beacon for this session. With Redis
 *   live the budget is per-subject-per-day (several samples, so the report's percentiles describe real
 *   spread); without Redis it degrades to the original once-per-day Postgres check. Errors → false so a
 *   blip never over-beacons.
 * @param {string} subject_key - `u:<user_id>` or `d:<script_id>:<hwid>`.
 * @param {string} day - WIB `YYYY-MM-DD`.
 * @returns {Promise<boolean>}
 */
export async function should_arm_beacon(subject_key: string, day: string): Promise<boolean> {

  const __hot = await dbg_cache.peek_sample_slot(subject_key, day).catch(() => null)
  if (__hot !== null) return __hot

  return debug_beacon_exists_today(subject_key, day)
    .then((__exists) => !__exists)
    .catch(() => false)

}

/**
 * @description record one daily-debug beacon. upsert on (day, subject_key) with ignoreDuplicates so a
 *   race of first-of-day sessions collapses to a single row. never throws to the caller's hot path.
 * @param {debug_beacon_input} input
 * @returns {Promise<void>}
 */
export async function record_debug_beacon(input: debug_beacon_input): Promise<void> {

  const { error } = await get_supabase()
    .from('loader_debug_daily')
    .upsert(input, { onConflict: 'day,subject_key', ignoreDuplicates: true })

  if (error) throw error

}

/**
 * @description all beacons for a WIB day, oldest first. the 08:00 report aggregates these into executor
 *   / load-time / volume charts. paged because PostgREST caps a single response at `max-rows` (1000 by
 *   default), so a plain `.limit(100000)` silently truncated a busy day — the report now reads the day
 *   whole, page by page, until a short page proves the end.
 * @param {string} day - WIB `YYYY-MM-DD`.
 * @returns {Promise<debug_beacon_row[]>}
 */
export async function aggregate_debug_day(day: string): Promise<debug_beacon_row[]> {

  const __page = 1000
  const __out: debug_beacon_row[] = []
  let   __from = 0

  for (;;) {
    const { data, error } = await get_supabase()
      .from('loader_debug_daily')
      .select('*')
      .eq('day', day)
      .order('created_at', { ascending: true })
      .order('id',         { ascending: true })
      .range(__from, __from + __page - 1)

    if (error) throw error
    const __rows = (data as debug_beacon_row[] | null) ?? []
    __out.push(...__rows)
    if (__rows.length < __page) break
    __from += __page
  }

  return __out

}

// - hard ceiling on the rows one analytics request may read. beacons are already capped to ~1 per user - \\
// - per day, so 30 days of a large script stays well under this; the cap is what keeps the endpoint's   - \\
// - cost flat if that ever stops being true.                                                            - \\
const __script_row_cap = 5000

// - the perf columns the script analytics endpoint actually reads. narrow on purpose: the report path   - \\
// - still uses select('*'), this one must not pull subject_key / session_id / user_id it never shows.    - \\
export type debug_beacon_perf_row = debug_beacon_perf & {
  day     : string
  executor: string
  load_s  : number
  fps_min : number | null
  fps_avg : number | null
}

/**
 * @description performance beacons for ONE script across an inclusive WIB day range, oldest first.
 *   paged like aggregate_debug_day (PostgREST caps a page at max-rows) and stopped at __script_row_cap
 *   so a huge script cannot turn one dashboard open into an unbounded read. ordering is deterministic
 *   (day, id) so a capped read is a stable sample rather than a random slice.
 * @param {string} script_id
 * @param {string} from_day - inclusive WIB `YYYY-MM-DD`.
 * @param {string} to_day - inclusive WIB `YYYY-MM-DD`.
 * @returns {Promise<debug_beacon_perf_row[]>}
 */
export async function beacons_for_script(
  script_id: string,
  from_day : string,
  to_day   : string,
): Promise<debug_beacon_perf_row[]> {

  const __page = 1000
  const __out: debug_beacon_perf_row[] = []
  let   __from = 0

  for (;;) {
    const __take = Math.min(__page, __script_row_cap - __out.length)
    if (__take <= 0) break

    const { data, error } = await get_supabase()
      .from('loader_debug_daily')
      .select('day, executor, load_s, loader_s, fps_min, fps_avg, fps_post_min, fps_post_avg, phases')
      .eq('script_id', script_id)
      .gte('day', from_day)
      .lte('day', to_day)
      .order('day', { ascending: true })
      .order('id',  { ascending: true })
      .range(__from, __from + __take - 1)

    if (error) throw error
    const __rows = (data as debug_beacon_perf_row[] | null) ?? []
    __out.push(...__rows)
    if (__rows.length < __take) break
    __from += __take
  }

  return __out

}
