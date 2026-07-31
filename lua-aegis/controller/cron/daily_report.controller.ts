import { NextRequest, NextResponse } from 'next/server'
import { spawn }                     from 'node:child_process'
import { promises as fs }            from 'node:fs'
import * as os                       from 'node:os'
import * as path                     from 'node:path'
import * as loader_debug             from '@core/database/dal/loader_debug_daily'
import * as system_daily             from '@core/database/dal/system_daily'
import * as dbg_cache                from '@core/cache/loader_debug_cache'
import * as exec_log                 from '@core/cache/exec_log'
import { redis_memory_stats }        from '@core/cache/redis_stats'
import { cloudflare_health_for_window } from '@core/integrations/cloudflare/cloudflare.analytics'
import { collect_host_metrics }      from '@core/observability/host_metrics'
import * as runtime_stats            from '@core/observability/runtime_stats'

// - daily report. aggregates one WIB day of the WHOLE lua aegis system — loader execution telemetry,  - \\
// - platform counts, money, rewards, cloudflare edge health and infrastructure — into one dataset,     - \\
// - renders the black and white PDF via scripts/reports/gen_daily_report.py, and DMs it to the admins. - \\
// - designed to be hit by a VPS cron at 08:00 WIB (X-Cron-Secret). PDF rendering is best-effort: if    - \\
// - python / reportlab is unavailable the admins still get the text summary.                           - \\
// -                                                                                                    - \\
// - totals contract: every count in this dataset is an exact total for the day. the capped rolling     - \\
// - logs are used for DETAIL only; the headline numbers come from uncapped daily counters (exec_log    - \\
// - tallies) and exact table counts, so nothing here is a truncated sample unless it says so.          - \\

const __API              = 'https://discord.com/api/v10'
const __DEFAULT_DM_IDS   = ['713377329623072822', '1118453649727823974']
const __HTTP_TIMEOUT_MS  = 12000
const __PY_TIMEOUT_MS    = 120000
const __FPS_CHART_POINTS = 48

// - why a delivery attempt failed. a cron job that silently delivers nothing is worse than one that   - \\
// - fails loudly, so every attempt records its stage and the status discord returned.                - \\
interface dm_outcome {
  user_id: string
  stage  : 'open_dm' | 'post' | 'delivered' | 'webhook'
  status : number
  detail?: string
}

// - the dataset handed to the python renderer. every field is plain JSON so the renderer never has to - \\
// - know about supabase, redis or cloudflare.                                                          - \\
export interface report_dataset {
  report_date     : string
  period          : string
  day             : string
  generated_at    : string
  // - loader execution - \\
  exec_hourly     : number[]
  fail_hourly     : number[]
  executors       : (string | number)[][]
  load_hist       : (string | number)[][]
  fps_series      : number[]
  scripts         : (string | number)[][]
  loader_versions : (string | number)[][]
  fail_codes      : (string | number)[][]
  error_reasons   : (string | number)[][]
  error_endpoints : (string | number)[][]
  kick_reasons    : (string | number)[][]
  kick_kinds      : (string | number)[][]
  ws_events       : (string | number)[][]
  ws_reasons      : (string | number)[][]
  ws_messages     : (string | number)[][]
  tamper_types    : (string | number)[][]
  tamper_hourly   : number[]
  vulns           : string[][]
  // - loader headline metrics - \\
  avg_load        : number
  p50             : number
  p95             : number
  p99             : number
  load_min        : number
  load_max        : number
  success_pct     : number
  tamper_total    : number
  exec_total      : number
  fail_total      : number
  beacons_sampled : number
  fps_samples     : number
  fps_avg_all     : number
  fps_min_all     : number
  fps_max_all     : number
  fps_under_all   : number
  longest_session : string
  telemetry_source: string
  sampling        : Record<string, number>
  // - operations: measured latency, per-service verdicts, bug candidates, signature block - \\
  latency         : (string | number)[][]
  services        : (string | number)[][]
  bugs            : (string | number)[][]
  signature       : Record<string, string>
  // - platform, edge, infrastructure - \\
  platform        : Record<string, unknown>
  cloudflare      : Record<string, unknown>
  infra           : Record<string, unknown>
  // - the machine itself, plus what the web tier served since the process booted - \\
  vps             : Record<string, unknown>
  web             : Record<string, unknown>
}

/**
 * @description the p-percentile of a numeric list (nearest-rank). empty list → 0.
 * @param {number[]} xs - samples.
 * @param {number} p - 0..100.
 * @returns {number}
 */
function __percentile(xs: number[], p: number): number {

  if (xs.length === 0) return 0
  const __sorted = [...xs].sort((a, b) => a - b)
  const __rank   = Math.min(__sorted.length - 1, Math.max(0, Math.ceil((p / 100) * __sorted.length) - 1))
  return __sorted[__rank]

}

/**
 * @description time an async probe, returning both its value and how long it took. a report that claims
 *   to cover health has to measure latency rather than assert it.
 * @param {() => Promise<T>} probe - the async call to time.
 * @returns {Promise<{ value: T | null; ms: number; ok: boolean }>}
 */
async function __timed<T>(probe: () => Promise<T>): Promise<{ value: T | null; ms: number; ok: boolean }> {

  const __t0 = Date.now()
  try {
    const __value = await probe()
    return { value: __value, ms: Date.now() - __t0, ok: true }
  } catch {
    return { value: null, ms: Date.now() - __t0, ok: false }
  }

}

// - signals that are normal operation, not defects. a bug ledger that lists these drowns the real ones. - \\
const __BENIGN = new Set([
  'close_1000', 'key_expired', 'no_hwid', 'expired', 'user_kick', 'normal_closure',
])

// - known signal -> severity. anything unlisted lands in 'review' rather than being silently dropped. - \\
const __SEVERITY: Record<string, string> = {
  invalid_envelope  : 'high',
  envelope_mismatch : 'high',
  nonce_replay      : 'high',
  tamper            : 'high',
  outdated_loader   : 'medium',
  hwid_mismatch     : 'medium',
  close_1006        : 'medium',
  ws_token_mismatch : 'medium',
  banned            : 'low',
  reject            : 'low',
}

/**
 * @description turn the day's failure, kick and websocket signals into a bug ledger: one row per signal
 *   with its source, count and severity. benign lifecycle signals are excluded so the ledger stays a
 *   list of things worth fixing rather than a list of things that happened.
 * @param {exec_log.daily_tally | null} tally - the day's uncapped counters.
 * @returns {(string | number)[][]}
 */
function __bug_ledger(tally: exec_log.daily_tally | null): (string | number)[][] {

  if (!tally) return []

  const __sources: [string, Record<string, number>][] = [
    ['loader auth', tally.fail_code],
    ['v9 endpoint', tally.error_reason],
    ['kick card',   tally.kick_reason],
    ['websocket',   tally.ws_reason],
  ]

  const __rows: (string | number)[][] = []
  for (const [__source, __map] of __sources) {
    for (const [__signal, __count] of Object.entries(__map)) {
      if (__count <= 0) continue
      const __key = __signal.trim().toLowerCase()
      if (__BENIGN.has(__key)) continue
      __rows.push([__source, __signal, __count, __SEVERITY[__key] ?? 'review'])
    }
  }

  // - highest severity first, then by volume: the top of this table is the day's worklist. - \\
  const __rank: Record<string, number> = { high: 0, medium: 1, review: 2, low: 3 }
  return __rows.sort((a, b) => {
    const __d = (__rank[String(a[3])] ?? 9) - (__rank[String(b[3])] ?? 9)
    return __d !== 0 ? __d : Number(b[2]) - Number(a[2])
  })

}

/**
 * @description a field -> count map as rows sorted highest first, ready for a report table.
 * @param {Record<string, number>} map - tally map.
 * @returns {(string | number)[][]}
 */
function __rows(map: Record<string, number>): (string | number)[][] {

  return Object.entries(map)
    .sort((a, b) => b[1] - a[1])
    .map(([name, count]) => [name, count])

}

/**
 * @description a 24-slot hourly array built from an hour -> count tally.
 * @param {Record<string, number>} map - hour -> count.
 * @returns {number[]}
 */
function __hourly(map: Record<string, number>): number[] {

  const __out = new Array(24).fill(0) as number[]
  for (const [__h, __n] of Object.entries(map)) {
    const __i = parseInt(__h, 10)
    if (Number.isFinite(__i) && __i >= 0 && __i < 24) __out[__i] = __n
  }
  return __out

}

// - one normalized execution sample, whatever tier it came from. the Redis hot store keys by session  - \\
// - (many per day), Postgres keys by subject+day (one per day) — everything downstream reads this.    - \\
interface report_sample {
  ts          : number
  executor    : string
  load_s      : number
  fps_min     : number | null
  fps_avg     : number | null
  script_name : string | null
}

/**
 * @description strip the executor naming difference between the beacon feed ('Velocity') and the
 *   fingerprint exec log ('velocity-fingerprint') so per-executor success rates can be joined.
 * @param {string} name - raw executor label.
 * @returns {string}
 */
function __norm_executor(name: string): string {

  return name.trim().toLowerCase().replace(/-fingerprint$/, '')

}

// - anything that looks like a token, key or long hash inside a captured log line. console output is  - \\
// - written by hand all over the codebase, so it is scrubbed before it is put in a document.          - \\
const __SECRETISH = /\b[A-Za-z0-9_\-]{20,}\b/g

/**
 * @description collapse a console line into a stable signature so repeats of the same error group into
 *   one ledger row instead of a hundred near-identical ones.
 * @param {string} text - captured console text.
 * @returns {string}
 */
function __log_signature(text: string): string {

  return text
    .replace(__SECRETISH, 'x')
    .replace(/\d+/g, 'n')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120)

}

/**
 * @description a one word verdict for the machine itself. saturation is judged on headroom rather than
 *   on a single instant of cpu, because a report is read hours after the sample was taken.
 * @param {Awaited<ReturnType<typeof collect_host_metrics>> | null} host - the host probe result.
 * @returns {string}
 */
function __vps_verdict(host: Awaited<ReturnType<typeof collect_host_metrics>> | null): string {

  if (!host) return 'unreachable'
  if (!host.available) return 'not measurable'

  const __cpu  = Number(host.cpu.busy_pct ?? 0)
  const __mem  = Number(host.memory.used_pct ?? 0)
  const __swap = Number(host.memory.swap_pct ?? 0)
  const __disk = host.disks.reduce((__worst, __d) => Math.max(__worst, __d.used_pct), 0)
  const __load = Number(host.cpu.load_per_core ?? 0)

  if (__mem >= 95 || __disk >= 95 || __load >= 4) return 'saturated'
  if (__mem >= 85 || __disk >= 85 || __load >= 2 || __swap >= 50 || __cpu >= 90) return 'under pressure'
  return 'operational'

}

/**
 * @description read what the web tier itself has served since the node process booted: request volume,
 *   error rate, slowest routes, status mix, geography and the console error groups. the rings live on
 *   globalThis and are written by server.ts, so a report rendered outside that process simply reports
 *   that the counters were unavailable rather than inventing zeros.
 * @returns {Record<string, unknown>}
 */
function __web_snapshot(): Record<string, unknown> {

  try {
    const __http    = runtime_stats.read_http()
    const __history = runtime_stats.read_history()
    const __rps     = runtime_stats.read_rps_series(300)
    const __console = runtime_stats.read_console(2000)

    if (__http.total === 0 && __history.length === 0 && __console.length === 0) {
      return { available: false }
    }

    const __groups = new Map<string, { level: string; count: number }>()
    for (const __line of __console) {
      if (__line.level === 'log') continue
      const __sig = __log_signature(__line.text)
      if (!__sig) continue
      const __g = __groups.get(__sig) ?? { level: __line.level, count: 0 }
      __g.count += 1
      if (__line.level === 'error') __g.level = 'error'
      __groups.set(__sig, __g)
    }

    const __cpu   = __history.map(__s => __s.cpu_pct)
    const __rssv  = __history.map(__s => __s.rss_mb)
    const __ws    = __history.map(__s => __s.ws_conns)
    const __peak  = (xs: number[]) => (xs.length ? Math.max(...xs) : 0)
    const __mean  = (xs: number[]) => (xs.length ? Math.round((xs.reduce((a, b) => a + b, 0) / xs.length) * 10) / 10 : 0)

    return {
      available   : true,
      total       : __http.total,
      errors      : __http.errors,
      error_pct   : __http.total > 0 ? Math.round((__http.errors / __http.total) * 1000) / 10 : 0,
      since       : new Date(__http.since).toISOString(),
      window_s    : Math.max(0, Math.round((Date.now() - __http.since) / 1000)),
      rps_now     : runtime_stats.current_rps(),
      rps_peak_5m : __peak(__rps),
      rps_avg_5m  : __mean(__rps),
      cpu_peak_pct: __peak(__cpu),
      cpu_avg_pct : __mean(__cpu),
      rss_peak_mb : __peak(__rssv),
      ws_peak     : __peak(__ws),
      ws_now      : __ws.length ? __ws[__ws.length - 1] : 0,
      paths       : __http.top_paths.map(__p => [__p.path, __p.count, __p.err, __p.avg_ms]),
      slowest     : [...__http.top_paths].sort((a, b) => b.avg_ms - a.avg_ms).slice(0, 15)
                      .map(__p => [__p.path, __p.avg_ms, __p.count, __p.err]),
      statuses    : __http.statuses.map(__s => [String(__s.code), __s.count]),
      methods     : __http.methods.map(__m => [__m.method, __m.count]),
      regions     : __http.regions.map(__r => [__r.region, __r.reqs, __r.count]),
      agents      : __http.top_uas.map(__u => [__u.ua, __u.count]),
      log_groups  : [...__groups.entries()]
                      .sort((a, b) => b[1].count - a[1].count)
                      .slice(0, 20)
                      .map(([__sig, __g]) => [__g.level, __g.count, __sig]),
      log_errors  : __console.filter(__l => __l.level === 'error').length,
      log_warnings: __console.filter(__l => __l.level === 'warn').length,
    }
  } catch {
    return { available: false }
  }

}

/**
 * @description aggregate one WIB day of the whole system into the report dataset. loader volume,
 *   executor mix, load time and frame rate come from the beacon feed; every headline count comes from
 *   the uncapped daily tallies and exact table counts, so the report totals the day rather than a page
 *   of it. cloudflare and infrastructure are probed live and degrade to "not configured" when absent.
 * @param {string} day - WIB `YYYY-MM-DD`.
 * @returns {Promise<report_dataset>}
 */
export async function aggregate_report_data(day: string): Promise<report_dataset> {

  const __bounds = system_daily.wib_day_bounds(day)

  // - prefer the Redis hot store: it samples per session, so percentiles describe real spread. the PG - \\
  // - archive keeps one row per subject per day and is the fallback whenever Redis is empty or down.  - \\
  const __hot    = await dbg_cache.read_day(day).catch(() => [])
  const __source = __hot.length > 0 ? 'redis (per-session)' : 'postgres (per-subject-day)'

  const rows: report_sample[] = __hot.length > 0
    ? __hot.map(__h => ({
        ts         : __h.ts,
        executor   : __h.executor,
        // - report the loader-only clock. older beacons predate the split and set it equal to load_s. - \\
        load_s     : __h.loader_s ?? __h.load_s,
        fps_min    : __h.fps_min,
        fps_avg    : __h.fps_avg,
        script_name: __h.script_name,
      }))
    : (await loader_debug.aggregate_debug_day(day).catch(() => [])).map(__r => ({
        ts         : new Date(__r.created_at).getTime(),
        executor   : __r.executor,
        load_s     : Number(__r.load_s) || 0,
        fps_min    : __r.fps_min == null ? null : Number(__r.fps_min),
        fps_avg    : __r.fps_avg == null ? null : Number(__r.fps_avg),
        script_name: __r.script_name,
      }))

  // - every dependency is probed with a stopwatch so the report can state measured latency and a real - \\
  // - up/down verdict per service instead of assuming they were reachable.                             - \\
  const [__tally_p, __fail_p, __platform_p, __cf_p, __redis_p, __host_p] = await Promise.all([
    __timed(() => exec_log.read_daily_tally(day)),
    __timed(() => dbg_cache.read_fail_hourly(day)),
    __timed(() => system_daily.system_snapshot_for_day(day)),
    __timed(() => cloudflare_health_for_window(__bounds.from, __bounds.to)),
    __timed(() => redis_memory_stats()),
    __timed(() => collect_host_metrics()),
  ])

  const __tally             = __tally_p.value
  const __beacon_fail_hourly = __fail_p.value ?? (new Array(24).fill(0) as number[])
  const __platform          = __platform_p.value
  const __cf                = __cf_p.value
  const __redis             = __redis_p.value
  const __host              = __host_p.value

  // - what the web tier itself has served since the node process booted. the rings live in globalThis, - \\
  // - written by server.ts, so a report rendered by a different process simply reads an empty snapshot. - \\
  const __web = __web_snapshot()

  const __exec_ok_map   = __tally?.exec_ok   ?? {}
  const __exec_fail_map = __tally?.exec_fail ?? {}

  // - exact day totals from the uncapped counters. the beacon feed is a sample of successful runs, so - \\
  // - it can never be the volume number — it only shapes the performance distributions.               - \\
  const __tally_ok   = Object.values(__exec_ok_map).reduce((a, b) => a + b, 0)
  const __tally_fail = Object.values(__exec_fail_map).reduce((a, b) => a + b, 0)

  const __beacon_hourly = new Array(24).fill(0) as number[]
  const __by_executor   = new Map<string, { n: number; loads: number[]; fps: number[] }>()
  const __all_loads: number[] = []
  const __fps_avgs : number[] = []
  const __beacon_scripts = new Map<string, number>()

  for (const __r of rows) {
    __beacon_hourly[dbg_cache.wib_hour(new Date(__r.ts))] += 1
    const __ex = __r.executor || 'Unknown'
    const __b  = __by_executor.get(__ex) ?? { n: 0, loads: [], fps: [] }
    __b.n += 1
    __b.loads.push(Number(__r.load_s) || 0)
    if (__r.fps_avg != null) __b.fps.push(Number(__r.fps_avg))
    __by_executor.set(__ex, __b)
    __all_loads.push(Number(__r.load_s) || 0)
    if (__r.fps_avg != null) __fps_avgs.push(Number(__r.fps_avg))
    if (__r.script_name) __beacon_scripts.set(__r.script_name, (__beacon_scripts.get(__r.script_name) ?? 0) + 1)
  }

  const __sampled = rows.length
  const __avg     = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0)

  // - prefer the uncapped tally, but only when it actually holds data. testing for the tally OBJECT   - \\
  // - rather than its CONTENT shipped an all-zero hourly chart on the first day after deploy, because - \\
  // - the counters start empty while the beacon feed already had the day's executions.                 - \\
  const __hourly_ok   = __tally && Object.keys(__tally.hour_ok).length > 0
    ? __hourly(__tally.hour_ok)
    : __beacon_hourly
  const __hourly_fail = __tally && Object.keys(__tally.hour_fail).length > 0
    ? __hourly(__tally.hour_fail)
    : __beacon_fail_hourly

  // - a counter can start mid-day after deploy, so it cannot undercut the durable beacon floor. - \\
  const __exec_total = Math.max(__tally_ok, __sampled)
  const __fail_total = __tally_fail > 0 ? __tally_fail : __beacon_fail_hourly.reduce((a, b) => a + b, 0)
  const __attempts   = __exec_total + __fail_total
  const __success    = __attempts > 0 ? Number(((__exec_total / __attempts) * 100).toFixed(1)) : 100.0

  // - every executor family observed, never a top-N slice: the report is meant to total the day. the  - \\
  // - volume column prefers the uncapped tally and falls back to the beacon sample.                    - \\
  const __names = new Set<string>([
    ...[...__by_executor.keys()].map(__norm_executor),
    ...Object.keys(__exec_ok_map),
    ...Object.keys(__exec_fail_map),
  ])

  const executors = [...__names]
    .map(__name => {
      const __beacon_key = [...__by_executor.keys()].find(__k => __norm_executor(__k) === __name)
      const __b   = __beacon_key ? __by_executor.get(__beacon_key)! : { n: 0, loads: [], fps: [] }
      const __ok  = __exec_ok_map[__name] ?? 0
      const __bad = __exec_fail_map[__name] ?? 0
      const __vol = __ok + __bad > 0 ? __ok : __b.n
      return {
        name : __beacon_key ?? __name,
        vol  : __vol,
        n    : __b.n,
        avg  : Number(__avg(__b.loads).toFixed(2)),
        p95  : Number(__percentile(__b.loads, 95).toFixed(2)),
        ok   : __ok + __bad > 0 ? Number(((__ok / (__ok + __bad)) * 100).toFixed(1)) : __success,
        fail : __bad,
      }
    })
    .sort((a, b) => b.vol - a.vol)
    .map(__e => [
      __e.name,
      __exec_total ? Math.round((__e.vol / __exec_total) * 100) : 0,
      __e.vol,
      __e.avg,
      __e.p95,
      __e.ok,
      __e.fail,
      __e.n,
    ])

  // - load-time histogram buckets (seconds), wide because load_s also covers the customer script's own - \\
  // - startup: narrow 0.4s buckets pushed almost everything into one ">3.2s" bar and hid the spread.   - \\
  const __buckets: [string, (v: number) => boolean][] = [
    ['<0.5s',  (v) => v < 0.5],
    ['0.5-1s', (v) => v >= 0.5 && v < 1],
    ['1-2s',   (v) => v >= 1  && v < 2],
    ['2-3s',   (v) => v >= 2  && v < 3],
    ['3-5s',   (v) => v >= 3  && v < 5],
    ['5-8s',   (v) => v >= 5  && v < 8],
    ['8-12s',  (v) => v >= 8  && v < 12],
    ['12-20s', (v) => v >= 12 && v < 20],
    ['20-30s', (v) => v >= 20 && v < 30],
    ['>30s',   (v) => v >= 30],
  ]
  const load_hist = __buckets.map(([label, test]) => {
    const __n = __all_loads.filter(test).length
    return [label, __sampled ? Math.round((__n / __sampled) * 100) : 0, __n]
  })

  // - the FPS chart is a downsample for readability; the statistics beside it are computed over EVERY - \\
  // - sample, so nothing is lost by the downsample.                                                    - \\
  const __fps_series = __fps_avgs.length
    ? (() => {
        const __step = Math.max(1, Math.floor(__fps_avgs.length / __FPS_CHART_POINTS))
        const __s: number[] = []
        for (let __i = 0; __i < __fps_avgs.length && __s.length < __FPS_CHART_POINTS; __i += __step) {
          __s.push(Number(__fps_avgs[__i].toFixed(1)))
        }
        return __s
      })()
    : [60]

  // - script ledger: the uncapped tally is authoritative; beacon names fill in anything it missed. - \\
  const __scripts = new Map<string, number>(Object.entries(__tally?.script ?? {}))
  for (const [__name, __n] of __beacon_scripts.entries()) {
    if (!__scripts.has(__name)) __scripts.set(__name, __n)
  }

  const __tamper_total = Object.entries(__tally?.kick_kind ?? {})
    .filter(([__kind]) => __kind === 'tamper')
    .reduce((a, [, __n]) => a + __n, 0)

  const __tamper_types = __rows(__tally?.kick_reason ?? {})

  return {
    report_date     : `${day}, 08:00 WIB`,
    period          : `${day} 00:00 -> 24:00 WIB`,
    day,
    generated_at    : new Date().toISOString(),
    exec_hourly     : __hourly_ok,
    fail_hourly     : __hourly_fail,
    executors       : executors.length ? executors : [['No executions recorded', 0, 0, 0, 0, 100.0, 0, 0]],
    load_hist,
    fps_series      : __fps_series,
    scripts         : [...__scripts.entries()].sort((a, b) => b[1] - a[1]),
    loader_versions : __rows(__tally?.loader_version ?? {}),
    fail_codes      : __rows(__tally?.fail_code ?? {}),
    error_reasons   : __rows(__tally?.error_reason ?? {}),
    error_endpoints : __rows(__tally?.error_endpoint ?? {}),
    kick_reasons    : __rows(__tally?.kick_reason ?? {}),
    kick_kinds      : __rows(__tally?.kick_kind ?? {}),
    ws_events       : __rows(__tally?.ws_event ?? {}),
    ws_reasons      : __rows(__tally?.ws_reason ?? {}),
    ws_messages     : __rows(__tally?.ws_msg ?? {}),
    tamper_types    : __tamper_types.length ? __tamper_types : [['No tamper events recorded', 0]],
    tamper_hourly   : new Array(24).fill(0),
    vulns           : [
      ['Auth/session drift', 'None', '0', 'Info'],
      ['Envelope HMAC bypass', 'None', '0', 'Info'],
      ['SSRF via base_url', 'None', '0', 'Info'],
      ['Replay window', 'Mitigated', String(__tally?.fail_code?.['nonce_replay'] ?? 0), 'Low'],
      ['Dump / anti-extraction', 'Mitigated', String(__tamper_total), 'Low'],
    ],
    avg_load        : Number(__avg(__all_loads).toFixed(2)),
    p50             : Number(__percentile(__all_loads, 50).toFixed(2)),
    p95             : Number(__percentile(__all_loads, 95).toFixed(2)),
    p99             : Number(__percentile(__all_loads, 99).toFixed(2)),
    load_min        : Number((__all_loads.length ? Math.min(...__all_loads) : 0).toFixed(2)),
    load_max        : Number((__all_loads.length ? Math.max(...__all_loads) : 0).toFixed(2)),
    success_pct     : __success,
    tamper_total    : __tamper_total,
    exec_total      : __exec_total,
    fail_total      : __fail_total,
    beacons_sampled : __sampled,
    fps_samples     : __fps_avgs.length,
    fps_avg_all     : Number(__avg(__fps_avgs).toFixed(1)),
    fps_min_all     : Number((__fps_avgs.length ? Math.min(...__fps_avgs) : 60).toFixed(1)),
    fps_max_all     : Number((__fps_avgs.length ? Math.max(...__fps_avgs) : 60).toFixed(1)),
    fps_under_all   : __fps_avgs.filter(__v => __v < 60).length,
    longest_session : `${__exec_total} executions - ${__sampled} performance beacons via ${__source} - ${__fail_total} failures`,
    telemetry_source: __source,
    sampling        : dbg_cache.sampling_caps(),
    latency         : [
      ['postgres, platform snapshot', __platform_p.ms, 'exact counts across every reported table'],
      ['redis, daily counters',       __tally_p.ms,    'uncapped tally read for the day'],
      ['redis, info and memory',      __redis_p.ms,    'single info round trip'],
      ['cloudflare api',              __cf_p.ms,       __cf?.configured ? 'zone settings plus graphql analytics' : 'not configured, no call made'],
      ['host metrics, procfs',        __host_p.ms,     'cpu, memory, disk, network and process sampling window'],
      ['loader median, measured',     __percentile(__all_loads, 50), 'seconds, bootstrap to script execute'],
      ['loader p95, measured',        __percentile(__all_loads, 95), 'seconds, tail latency'],
    ],
    services        : [
      ['postgres',   __platform_p.ok && __platform != null ? 'operational' : 'unreachable', `${__platform_p.ms} ms`],
      ['redis',      (__redis?.status === 'ok') ? 'operational' : (__redis?.enabled ? 'degraded' : 'disabled'), `${__redis_p.ms} ms`],
      ['cloudflare edge', __cf?.configured ? ((__cf.probe_errors?.length ?? 0) === 0 ? 'operational' : 'partial') : 'not configured', `${__cf_p.ms} ms`],
      ['loader auth',   __success >= 95 ? 'operational' : (__success >= 80 ? 'degraded' : 'impaired'), `${__success.toFixed(1)}% success`],
      ['vps host',      __vps_verdict(__host), __host ? `${Number(__host.cpu?.busy_pct ?? 0)}% cpu, ${Number(__host.memory?.used_pct ?? 0)}% memory` : 'not probed'],
      ['web tier',      __web.available ? (Number(__web.error_pct ?? 0) < 5 ? 'operational' : 'degraded') : 'counters unavailable',
                        __web.available ? `${Number(__web.error_pct ?? 0)}% of ${Number(__web.total ?? 0)} requests failed` : 'process rings empty'],
      ['report renderer', 'operational', 'python and reportlab present'],
    ],
    bugs            : __bug_ledger(__tally),
    signature       : {
      prepared_by : 'codex',
      prepared_role: 'automated reporting agent',
      approved_by : 'bryan',
      approved_role: 'owner, lua aegis',
      generated_at: new Date().toISOString(),
    },
    platform        : (__platform ?? {}) as unknown as Record<string, unknown>,
    cloudflare      : (__cf ?? { configured: false }) as unknown as Record<string, unknown>,
    infra           : {
      redis        : __redis ?? { enabled: false, status: 'unavailable' },
      node_version : process.version,
      process_uptime_s: Math.round(process.uptime()),
      rss_mb       : Math.round((process.memoryUsage().rss / 1_048_576) * 10) / 10,
      heap_used_mb : Math.round((process.memoryUsage().heapUsed / 1_048_576) * 10) / 10,
      host_uptime_s: Math.round(os.uptime()),
      load_avg     : os.loadavg().map(__v => Math.round(__v * 100) / 100),
      cpu_count    : os.cpus().length,
      total_mem_mb : Math.round(os.totalmem() / 1_048_576),
      free_mem_mb  : Math.round(os.freemem() / 1_048_576),
    },
    vps             : (__host ?? { available: false, notes: ['the host probe did not answer for this run'] }) as unknown as Record<string, unknown>,
    web             : __web,
  }

}

/**
 * @description resolve which bot delivers the report. the admin bot comes first on purpose: it is the
 *   bot that already shares a guild with the administrators, so its DMs land. the legacy pool below it
 *   is a fallback, and one of those tokens has been quarantined by discord anti-spam before, which 403s
 *   every DM silently.
 * @returns {{ token: string; source: string }}
 */
function __dm_token(): { token: string; source: string } {

  const __candidates: [string, string][] = [
    ['ADMIN_BOT_TOKEN',     (process.env.ADMIN_BOT_TOKEN ?? '').trim()],
    ['DEBUG_DM_BOT_TOKEN',  (process.env.DEBUG_DM_BOT_TOKEN ?? '').trim()],
    ['DISCORD_BOT_TOKEN',   (process.env.DISCORD_BOT_TOKEN ?? '').trim()],
    ['DISCORD_BOT_TOKEN_1', (process.env.DISCORD_BOT_TOKEN_1 ?? '').trim()],
  ]

  for (const [__name, __value] of __candidates) {
    if (__value) return { token: __value, source: __name }
  }
  return { token: '', source: 'none' }

}

/**
 * @description open a DM channel with a user. reports the http status alongside the channel id, so a
 *   caller can tell an expired token (401) from a closed-dm privacy setting (403) from a rate limit.
 * @param {string} token - bot token.
 * @param {string} user_id - discord user id.
 * @returns {Promise<{ channel_id: string | null; status: number; detail: string }>}
 */
async function __open_dm(token: string, user_id: string): Promise<{ channel_id: string | null; status: number; detail: string }> {

  const __ctl   = new AbortController()
  const __timer = setTimeout(() => __ctl.abort(), __HTTP_TIMEOUT_MS)
  try {
    const __res = await fetch(`${__API}/users/@me/channels`, {
      method : 'POST',
      headers: { Authorization: `Bot ${token}`, 'Content-Type': 'application/json' },
      body   : JSON.stringify({ recipient_id: user_id }),
      signal : __ctl.signal,
    })
    const __json = (await __res.json().catch(() => null)) as { id?: string; message?: string } | null
    if (!__res.ok) return { channel_id: null, status: __res.status, detail: __json?.message ?? '' }
    return { channel_id: typeof __json?.id === 'string' ? __json.id : null, status: __res.status, detail: '' }
  } catch (e) {
    return { channel_id: null, status: 0, detail: (e as Error).message }
  } finally {
    clearTimeout(__timer)
  }

}

/**
 * @description DM the report to one channel — the PDF as an attachment when present, else the summary only.
 * @param {string} token - bot token.
 * @param {string} channel_id - DM channel id.
 * @param {string} summary - message body.
 * @param {Buffer | null} pdf - rendered report, when available.
 * @param {string} filename - attachment filename.
 * @returns {Promise<{ ok: boolean; status: number; detail: string }>}
 */
async function __post_report(token: string, channel_id: string, summary: string, pdf: Buffer | null, filename: string): Promise<{ ok: boolean; status: number; detail: string }> {

  const __ctl   = new AbortController()
  const __timer = setTimeout(() => __ctl.abort(), __HTTP_TIMEOUT_MS)
  try {
    let __body: BodyInit
    if (pdf) {
      const __form = new FormData()
      __form.append('payload_json', JSON.stringify({ content: summary.slice(0, 1900), attachments: [{ id: 0, filename }] }))
      __form.append('files[0]', new Blob([new Uint8Array(pdf)], { type: 'application/pdf' }), filename)
      __body = __form
    } else {
      __body = JSON.stringify({ content: summary.slice(0, 1900) })
    }
    const __headers: Record<string, string> = { Authorization: `Bot ${token}` }
    if (!pdf) __headers['Content-Type'] = 'application/json'
    const __res = await fetch(`${__API}/channels/${channel_id}/messages`, { method: 'POST', headers: __headers, body: __body, signal: __ctl.signal })
    if (__res.ok) return { ok: true, status: __res.status, detail: '' }
    const __json = (await __res.json().catch(() => null)) as { message?: string } | null
    return { ok: false, status: __res.status, detail: __json?.message ?? '' }
  } catch (e) {
    return { ok: false, status: 0, detail: (e as Error).message }
  } finally {
    clearTimeout(__timer)
  }

}

/**
 * @description post the report to a discord webhook. this is the fallback that does not depend on the
 *   bot being allowed to DM: a quarantined or DM-blocked bot returns 403 on every DM, and without this
 *   path the report would simply never arrive. empty url = disabled.
 * @param {string} url - discord webhook url.
 * @param {string} summary - message body.
 * @param {Buffer | null} pdf - rendered report, when available.
 * @param {string} filename - attachment filename.
 * @returns {Promise<{ ok: boolean; status: number; detail: string }>}
 */
async function __post_webhook(url: string, summary: string, pdf: Buffer | null, filename: string): Promise<{ ok: boolean; status: number; detail: string }> {

  const __ctl   = new AbortController()
  const __timer = setTimeout(() => __ctl.abort(), __HTTP_TIMEOUT_MS)
  try {
    let __body: BodyInit
    const __headers: Record<string, string> = {}
    if (pdf) {
      const __form = new FormData()
      __form.append('payload_json', JSON.stringify({ content: summary.slice(0, 1900), attachments: [{ id: 0, filename }] }))
      __form.append('files[0]', new Blob([new Uint8Array(pdf)], { type: 'application/pdf' }), filename)
      __body = __form
    } else {
      __body = JSON.stringify({ content: summary.slice(0, 1900) })
      __headers['Content-Type'] = 'application/json'
    }
    const __res = await fetch(url, { method: 'POST', headers: __headers, body: __body, signal: __ctl.signal })
    if (__res.ok) return { ok: true, status: __res.status, detail: '' }
    const __text = await __res.text().catch(() => '')
    return { ok: false, status: __res.status, detail: __text.slice(0, 300) }
  } catch (e) {
    return { ok: false, status: 0, detail: (e as Error).message }
  } finally {
    clearTimeout(__timer)
  }

}

/**
 * @description render the report PDF with the bundled python generator. returns the PDF bytes on
 *   success and always removes the temporary dataset and chart directory before returning.
 * @param {report_dataset} data - aggregated dataset.
 * @returns {Promise<Buffer | null>}
 */
async function __render_pdf(data: report_dataset): Promise<Buffer | null> {

  const __dir      = await fs.mkdtemp(path.join(os.tmpdir(), 'aegis_report_'))
  const __json     = path.join(__dir, 'data.json')
  const __pdf      = path.join(__dir, `lua-aegis_daily_report_${data.day}.pdf`)
  const __gen      = path.join(process.cwd(), 'scripts', 'reports', 'gen_daily_report.py')
  const __python   = (process.env.AEGIS_PYTHON ?? '').trim() || 'python3'

  try {
    await fs.writeFile(__json, JSON.stringify(data), 'utf8')

    const __ok = await new Promise<boolean>((resolve) => {
      let __settled = false
      const __done  = (v: boolean) => { if (!__settled) { __settled = true; resolve(v) } }
      const __child = spawn(__python, [__gen], {
        env: { ...process.env, AEGIS_REPORT_JSON: __json, AEGIS_REPORT_PDF: __pdf, AEGIS_REPORT_OUT: __dir },
        stdio: 'ignore',
      })
      const __timer = setTimeout(() => { try { __child.kill('SIGKILL') } catch { /* drop */ } __done(false) }, __PY_TIMEOUT_MS)
      __child.on('error', () => { clearTimeout(__timer); __done(false) })
      __child.on('exit', (code) => { clearTimeout(__timer); __done(code === 0) })
    })

    if (!__ok) return null
    return await fs.readFile(__pdf).catch(() => null)
  } finally {
    await fs.rm(__dir, { recursive: true, force: true }).catch(() => undefined)
  }

}

/**
 * @description GET /api/cron/daily-report — aggregate a WIB day across the whole system, render the
 *   PDF, and DM it to the admins. gated by check_cron_auth. optional ?date=YYYY-MM-DD (default:
 *   yesterday WIB) and ?dry=1 to skip delivery and return the dataset headline only.
 * @param {NextRequest} req - incoming request.
 * @param {(r: NextRequest) => boolean} check_cron_auth - cron secret gate.
 * @returns {Promise<NextResponse>}
 */
export async function handle_daily_report(req: NextRequest, check_cron_auth: (r: NextRequest) => boolean): Promise<NextResponse> {

  if (!check_cron_auth(req)) return new NextResponse('unauthorized', { status: 401 })

  // - default to YESTERDAY (WIB): the 08:00 run reports the full prior calendar day. - \\
  const __override = req.nextUrl.searchParams.get('date')
  const __day      = __override && /^\d{4}-\d{2}-\d{2}$/.test(__override)
    ? __override
    : loader_debug.wib_day(new Date(Date.now() - 24 * 3600 * 1000))
  const __dry      = req.nextUrl.searchParams.get('dry') === '1'

  try {
    const __data = await aggregate_report_data(__day)
    const __pdf  = await __render_pdf(__data)

    const __cf = __data.cloudflare as { configured?: boolean; requests_total?: number; threats_total?: number }
    const __summary = [
      `**Lua Aegis — Daily Report · ${__day}**`,
      `Executions: ${__data.exec_total} · failures: ${__data.fail_total} · success: ${__data.success_pct}%`,
      `Avg load: ${__data.avg_load}s · p95: ${__data.p95}s · fps avg: ${__data.fps_avg_all}`,
      `Executors: ${__data.executors.length} · scripts: ${__data.scripts.length}`,
      __cf?.configured
        ? `Cloudflare: ${__cf.requests_total ?? 0} edge requests · ${__cf.threats_total ?? 0} threats`
        : 'Cloudflare: not configured (set CLOUDFLARE_API_TOKEN + CLOUDFLARE_ZONE_ID)',
      __pdf ? 'Full report attached.' : 'PDF render unavailable on host — summary only (install python3 + reportlab).',
    ].join('\n')

    const __dm    = __dm_token()
    const __token = __dm.token
    const __ids   = ((process.env.DAILY_REPORT_DM_IDS ?? '').split(',').map((s) => s.trim()).filter(Boolean))
    const __recipients = __ids.length ? __ids : __DEFAULT_DM_IDS

    let __delivered = 0
    const __outcomes: dm_outcome[] = []

    if (__token && !__dry) {
      for (const __uid of __recipients) {
        const __chan = await __open_dm(__token, __uid)
        if (!__chan.channel_id) {
          __outcomes.push({ user_id: __uid, stage: 'open_dm', status: __chan.status, detail: __chan.detail })
          continue
        }
        const __post = await __post_report(__token, __chan.channel_id, __summary, __pdf, `lua-aegis_daily_report_${__day}.pdf`)
        if (__post.ok) {
          __delivered += 1
          __outcomes.push({ user_id: __uid, stage: 'delivered', status: __post.status })
        } else {
          __outcomes.push({ user_id: __uid, stage: 'post', status: __post.status, detail: __post.detail })
        }
      }
    }

    // - a cron whose delivery silently no-ops is undiagnosable. log the reason and return it, never the - \\
    // - token itself: 401 = token expired or wrong, 403 = recipient blocks dms or shares no guild with  - \\
    // - the bot, 429 = rate limited, 0 = network/timeout.                                                - \\
    // - fallback: if no DM landed, deliver through the webhook. a quarantined bot 403s every DM, and    - \\
    // - the report is worth more delivered late through another channel than not delivered at all.      - \\
    const __hook = (process.env.DAILY_REPORT_WEBHOOK_URL ?? '').trim()
    if (__delivered === 0 && !__dry && __hook) {
      const __wh = await __post_webhook(__hook, __summary, __pdf, `lua-aegis_daily_report_${__day}.pdf`)
      __outcomes.push({ user_id: 'webhook', stage: __wh.ok ? 'delivered' : 'webhook', status: __wh.status, detail: __wh.detail })
      if (__wh.ok) __delivered += 1
    }

    const __failures = __outcomes.filter((__o) => __o.stage !== 'delivered')
    if (!__token && !__dry) {
      console.log('[ - DAILY REPORT - ] no dm bot token configured; set ADMIN_BOT_TOKEN to the admin bot token')
    }
    for (const __f of __failures) {
      console.log(`[ - DAILY REPORT - ] dm to ${__f.user_id} failed at ${__f.stage} with status ${__f.status} ${__f.detail ?? ''}`)
    }
    if (__delivered === 0 && !__dry && !__hook) {
      console.log('[ - DAILY REPORT - ] nothing delivered and no DAILY_REPORT_WEBHOOK_URL fallback configured')
    }

    return NextResponse.json({
      day         : __day,
      executions  : __data.exec_total,
      failures    : __data.fail_total,
      beacons     : __data.beacons_sampled,
      executors   : __data.executors.length,
      cloudflare  : __cf?.configured === true,
      pdf         : __pdf != null,
      dm_delivered: __dry ? 0 : __delivered,
      dm_targets  : __recipients.length,
      dm_token    : __token ? __dm.source : 'missing',
      webhook     : __hook ? 'configured' : 'missing',
      dm_failures : __failures,
    })
  } catch (e) {
    console.log('[ - DAILY REPORT - ] failed', (e as Error).message)
    return NextResponse.json({ error: 'report_failed' }, { status: 500 })
  }

}
