import { get_redis } from '@core/cache/redis'

// - Redis hot store for the daily loader-debug beacons. mirrors core/cache/exec_log.ts: Redis-only,    - \\
// - fire-and-forget on write, null-safe when REDIS_URL is unset. Postgres (loader_debug_daily) stays   - \\
// - the durable archive — this layer only makes the 08:00 report richer when Redis is live.            - \\
// -                                                                                                    - \\
// - Why it exists: the PG table carries `unique (day, subject_key)`, so it keeps ONE row per subject    - \\
// - per WIB day (first session only). That makes p95 / histograms unrepresentative. Redis is keyed by   - \\
// - session id instead, so every execution lands — capped per subject so one heavy re-executor can't    - \\
// - dominate the day, and TTL'd so memory stays bounded.                                                - \\
// -                                                                                                     - \\
// - Degradation contract (see core/cache/redis.ts): every read returns an empty/neutral value and every  - \\
// - write no-ops when Redis is absent. The report falls back to the PG aggregate untouched.              - \\

// - one execution sample. same shape as the PG row minus the db-assigned id/created_at, plus `ts` so    - \\
// - the report can bucket by WIB hour without a second lookup.                                          - \\
export interface dbg_sample {
  ts          : number                            // - unix ms of ingest                                 - \\
  session_id  : string
  subject_key : string
  project_id  : string | null
  script_id   : string | null
  user_id     : string | null
  executor    : string
  load_s      : number
  // - loader-only wall clock, stopped at handoff (before the customer script runs). load_s above is  - \\
  // - end to end and inflates with a heavy customer script, so report on this one.                    - \\
  loader_s    : number
  fps_min     : number | null
  fps_avg     : number | null
  script_name : string | null
}

const __TTL_S          = 10 * 24 * 60 * 60        // - 10 days: covers the 08:00 job + a few missed runs  - \\

/**
 * @description a positive integer env override, falling back to the built-in default.
 * @param {string} name - env var name.
 * @param {number} fallback - default when unset or unparseable.
 * @returns {number}
 */
function __cap(name: string, fallback: number): number {

  const __n = parseInt((process.env[name] ?? '').trim(), 10)
  return Number.isFinite(__n) && __n > 0 ? __n : fallback

}

// - sampling caps for the PERFORMANCE beacons only. execution/failure counts are exact regardless (see - \\
// - the uncapped tallies in core/cache/exec_log.ts) — these bound how many timing/FPS samples one day  - \\
// - and one subject may contribute, so a single heavy re-executor cannot skew the percentiles and one  - \\
// - busy day cannot exhaust memory. raise them via env when a wider sample is worth the memory.        - \\
const __SUBJECT_CAP    = __cap('AEGIS_BEACON_SUBJECT_CAP', 20)
const __DAY_CAP        = __cap('AEGIS_BEACON_DAY_CAP', 50000)

/**
 * @description the active beacon sampling caps, so the daily report can state them instead of leaving
 *   the reader to guess why the beacon count is below the execution count.
 * @returns {{ subject: number; day: number }}
 */
export function sampling_caps(): { subject: number; day: number } {

  return { subject: __SUBJECT_CAP, day: __DAY_CAP }

}

function __day_key(day: string): string {

  return `dbg:${day}`

}

function __hour_key(day: string): string {

  return `dbg:${day}:hour`

}

function __fail_key(day: string): string {

  return `dbg:${day}:fail`

}

function __subject_key(day: string, subject: string): string {

  return `dbg:${day}:seen:${subject}`

}

/**
 * @description the WIB (Asia/Jakarta) calendar day as `YYYY-MM-DD`, matching dal/loader_debug_daily.
 * @param {Date} [at] - instant to resolve; defaults to now.
 * @returns {string}
 */
export function wib_day(at: Date = new Date()): string {

  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta' }).format(at)

}

/**
 * @description the WIB hour bucket (0-23) for an instant.
 * @param {Date} [at] - instant to resolve; defaults to now.
 * @returns {number}
 */
export function wib_hour(at: Date = new Date()): number {

  const __h = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Jakarta', hour: '2-digit', hour12: false }).format(at)
  const __n = parseInt(__h, 10)
  return Number.isFinite(__n) ? Math.min(23, Math.max(0, __n)) : 0

}

/**
 * @description claim a sample slot for this subject on this day. INCR-based, so it doubles as the
 *   per-subject cap: returns false once the subject has already contributed __SUBJECT_CAP samples.
 *   Returns false when Redis is unavailable so callers treat "no claim" as "do not count in Redis".
 * @param {string} subject_key - `u:<user_id>` or `d:<script_id>:<hwid>`.
 * @param {string} day - WIB `YYYY-MM-DD`.
 * @returns {Promise<boolean>}
 */
export async function claim_sample_slot(subject_key: string, day: string): Promise<boolean> {

  const __redis = get_redis()
  if (!__redis) return false

  try {
    const __k = __subject_key(day, subject_key)
    const __n = await __redis.incr(__k)
    // - set the TTL only on first write; re-arming it every hit would keep a busy subject alive forever. - \\
    if (__n === 1) await __redis.expire(__k, __TTL_S)
    return __n <= __SUBJECT_CAP
  } catch {
    return false
  }

}

/**
 * @description whether this subject still has sample budget left today, WITHOUT consuming it. used by
 *   /v9/auth_init to decide if the post-handoff beacon should be armed for this session. returns null
 *   when Redis is unavailable so the caller falls back to the Postgres once-per-day check.
 * @param {string} subject_key - `u:<user_id>` or `d:<script_id>:<hwid>`.
 * @param {string} day - WIB `YYYY-MM-DD`.
 * @returns {Promise<boolean | null>}
 */
export async function peek_sample_slot(subject_key: string, day: string): Promise<boolean | null> {

  const __redis = get_redis()
  if (!__redis) return null

  try {
    const __raw = await __redis.get(__subject_key(day, subject_key))
    const __n   = __raw == null ? 0 : parseInt(__raw, 10)
    return !Number.isFinite(__n) || __n < __SUBJECT_CAP
  } catch {
    return null
  }

}

/**
 * @description store one execution sample in the day's hash, keyed by session id, and bump the WIB
 *   hourly counter. fire-and-forget: never blocks the beacon path, no-ops without Redis.
 * @param {string} day - WIB `YYYY-MM-DD`.
 * @param {dbg_sample} sample
 * @returns {void}
 */
export function record_sample(day: string, sample: dbg_sample): void {

  const __redis = get_redis()
  if (!__redis) return

  void (async () => {
    try {
      const __k = __day_key(day)
      // - memory guard: stop accepting new sessions once the day is saturated. existing fields still - \\
      // - update, so a re-beacon of a known session is never dropped.                                - \\
      const __size = await __redis.hlen(__k)
      if (__size >= __DAY_CAP && !(await __redis.hexists(__k, sample.session_id))) return

      await __redis.hset(__k, sample.session_id, JSON.stringify(sample))
      await __redis.expire(__k, __TTL_S)

      const __hk = __hour_key(day)
      await __redis.hincrby(__hk, String(wib_hour(new Date(sample.ts))), 1)
      await __redis.expire(__hk, __TTL_S)
    } catch {
      // - non-fatal: telemetry must never affect the loader path. - \\
    }
  })()

}

/**
 * @description bump the WIB hourly failure counter for a day. called from the shared v9 failure
 *   helpers so the report can show a real success rate instead of a hardcoded 100%.
 * @param {Date} [at] - instant of the failure; defaults to now.
 * @returns {void}
 */
export function record_failure(at: Date = new Date()): void {

  const __redis = get_redis()
  if (!__redis) return

  void (async () => {
    try {
      const __k = __fail_key(wib_day(at))
      await __redis.hincrby(__k, String(wib_hour(at)), 1)
      await __redis.expire(__k, __TTL_S)
    } catch {
      // - non-fatal. - \\
    }
  })()

}

/**
 * @description every sample recorded for a WIB day, oldest first. [] when Redis is unavailable or the
 *   day was never populated — callers must fall back to the Postgres aggregate.
 * @param {string} day - WIB `YYYY-MM-DD`.
 * @returns {Promise<dbg_sample[]>}
 */
export async function read_day(day: string): Promise<dbg_sample[]> {

  const __redis = get_redis()
  if (!__redis) return []

  const __raw = await __redis.hvals(__day_key(day)).catch(() => [] as string[])
  const __out: dbg_sample[] = []
  for (const __s of __raw) {
    try { __out.push(JSON.parse(__s) as dbg_sample) } catch { /* skip corrupt - \\ */ }
  }
  __out.sort((a, b) => a.ts - b.ts)
  return __out

}

/**
 * @description the 24-slot WIB failure histogram for a day. all-zero when Redis is unavailable.
 * @param {string} day - WIB `YYYY-MM-DD`.
 * @returns {Promise<number[]>}
 */
export async function read_fail_hourly(day: string): Promise<number[]> {

  const __out = new Array(24).fill(0) as number[]

  const __redis = get_redis()
  if (!__redis) return __out

  const __map = await __redis.hgetall(__fail_key(day)).catch(() => ({} as Record<string, string>))
  for (const [__h, __n] of Object.entries(__map)) {
    const __i = parseInt(__h, 10)
    const __v = parseInt(__n, 10)
    if (Number.isFinite(__i) && __i >= 0 && __i < 24 && Number.isFinite(__v)) __out[__i] = __v
  }
  return __out

}
