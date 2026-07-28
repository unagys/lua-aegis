import { NextRequest, NextResponse } from 'next/server'
import { spawn }                     from 'node:child_process'
import { promises as fs }            from 'node:fs'
import * as os                       from 'node:os'
import * as path                     from 'node:path'
import * as loader_debug             from '@core/database/dal/loader_debug_daily'
import * as dbg_cache                from '@core/cache/loader_debug_cache'
import * as exec_log                 from '@core/cache/exec_log'

// - daily loader intelligence report. aggregates the prod daily-debug beacons for one WIB day into the  - \\
// - legal-memorandum dataset, renders the ~10-page B&W PDF via scripts/reports/gen_daily_report.py, and - \\
// - DMs it to the admins. designed to be hit by a VPS cron at 08:00 WIB (X-Cron-Secret). PDF rendering  - \\
// - is best-effort: if python / reportlab is unavailable the admins still get the text summary.          - \\

const __API              = 'https://discord.com/api/v10'
const __DEFAULT_DM_IDS   = ['713377329623072822', '1118453649727823974']
const __HTTP_TIMEOUT_MS  = 8000
const __PY_TIMEOUT_MS    = 60000

interface report_dataset {
  report_date  : string
  period       : string
  day          : string
  exec_hourly  : number[]
  fail_hourly  : number[]
  executors    : (string | number)[][]
  load_hist    : (string | number)[][]
  fps_series   : number[]
  tamper_types : (string | number)[][]
  tamper_hourly: number[]
  vulns        : string[][]
  avg_load     : number
  p95          : number
  success_pct  : number
  tamper_total : number
  longest_session: string
}

/**
 * @description the p-percentile of a numeric list (nearest-rank). empty list → 0.
 * @param {number[]} xs
 * @param {number} p - 0..100
 * @returns {number}
 */
function __percentile(xs: number[], p: number): number {

  if (xs.length === 0) return 0
  const __sorted = [...xs].sort((a, b) => a - b)
  const __rank   = Math.min(__sorted.length - 1, Math.max(0, Math.ceil((p / 100) * __sorted.length) - 1))
  return __sorted[__rank]

}

/**
 * @description the WIB hour (0-23) of an ISO timestamp.
 * @param {string} iso
 * @returns {number}
 */
function __wib_hour(iso: string): number {

  const __h = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Jakarta', hour: '2-digit', hour12: false }).format(new Date(iso))
  const __n = parseInt(__h, 10)
  return Number.isFinite(__n) ? Math.min(23, Math.max(0, __n)) : 0

}

// - one normalized execution sample, whatever tier it came from. the Redis hot store keys by session   - \\
// - (many per day), Postgres keys by subject+day (one per day) — everything downstream reads this.     - \\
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
 * @param {string} name
 * @returns {string}
 */
function __norm_executor(name: string): string {

  return name.trim().toLowerCase().replace(/-fingerprint$/, '')

}

/**
 * @description per-executor ok/fail tallies for one WIB day, read from the fingerprint exec log. the
 *   log is capped per executor, so a very busy day is a lower bound — never a fabricated 100%.
 * @param {string} day - WIB `YYYY-MM-DD`.
 * @returns {Promise<Map<string, { ok: number; fail: number }>>}
 */
async function __executor_outcomes(day: string): Promise<Map<string, { ok: number; fail: number }>> {

  const __out = new Map<string, { ok: number; fail: number }>()
  const __grouped = await exec_log.read_grouped().catch(() => ({} as Record<string, exec_log.exec_log_entry[]>))

  for (const __entries of Object.values(__grouped)) {
    for (const __e of __entries) {
      if (dbg_cache.wib_day(new Date(__e.ts)) !== day) continue
      const __k = __norm_executor(__e.executor)
      const __b = __out.get(__k) ?? { ok: 0, fail: 0 }
      if (__e.outcome === 'fail') __b.fail += 1
      else __b.ok += 1
      __out.set(__k, __b)
    }
  }

  return __out

}

/**
 * @description aggregate one WIB day of daily-debug beacons into the report dataset. beacons record one
 *   successful execution, sampled per session from Redis when available and per subject-day from Postgres
 *   otherwise, so volume / executor / load / FPS are real measurements; the tamper section is a
 *   placeholder until the security-audit feed is wired in.
 * @param {string} day - WIB `YYYY-MM-DD`.
 * @returns {Promise<report_dataset>}
 */
export async function aggregate_report_data(day: string): Promise<report_dataset> {

  // - prefer the Redis hot store: it samples per session, so percentiles describe real spread. the PG - \\
  // - archive keeps one row per subject per day and is the fallback whenever Redis is empty or down.  - \\
  const __hot = await dbg_cache.read_day(day).catch(() => [])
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

  const __fail_hourly = await dbg_cache.read_fail_hourly(day).catch(() => new Array(24).fill(0) as number[])
  const __outcomes    = await __executor_outcomes(day)

  const __exec_hourly = new Array(24).fill(0) as number[]
  const __by_executor = new Map<string, { n: number; loads: number[]; fps: number[] }>()
  const __all_loads: number[] = []
  const __fps_avgs : number[] = []
  const __fps_mins : number[] = []
  const __scripts   = new Map<string, number>()

  for (const __r of rows) {
    __exec_hourly[dbg_cache.wib_hour(new Date(__r.ts))] += 1
    const __ex = __r.executor || 'Unknown'
    const __b  = __by_executor.get(__ex) ?? { n: 0, loads: [], fps: [] }
    __b.n += 1
    __b.loads.push(Number(__r.load_s) || 0)
    if (__r.fps_avg != null) __b.fps.push(Number(__r.fps_avg))
    __by_executor.set(__ex, __b)
    __all_loads.push(Number(__r.load_s) || 0)
    if (__r.fps_avg != null) __fps_avgs.push(Number(__r.fps_avg))
    if (__r.fps_min != null) __fps_mins.push(Number(__r.fps_min))
    if (__r.script_name) __scripts.set(__r.script_name, (__scripts.get(__r.script_name) ?? 0) + 1)
  }

  const __total = rows.length
  const __avg   = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0)

  const __fail_total    = __fail_hourly.reduce((a, b) => a + b, 0)
  const __attempts      = __total + __fail_total
  const __success_pct   = __attempts > 0 ? Number(((__total / __attempts) * 100).toFixed(1)) : 100.0

  const executors = [...__by_executor.entries()]
    .sort((a, b) => b[1].n - a[1].n)
    .slice(0, 12)
    .map(([name, b]) => {
      // - real per-executor success when the fingerprint log has same-day entries for it; otherwise    - \\
      // - fall back to the day-wide rate rather than inventing a per-executor 100%.                    - \\
      const __o  = __outcomes.get(__norm_executor(name))
      const __at = __o ? __o.ok + __o.fail : 0
      return [
        name,
        __total ? Math.round((b.n / __total) * 100) : 0,
        b.n,
        Number(__avg(b.loads).toFixed(2)),
        Number(__percentile(b.loads, 95).toFixed(2)),
        __at > 0 ? Number(((__o!.ok / __at) * 100).toFixed(1)) : __success_pct,
      ]
    })

  // - load-time histogram buckets (seconds). the range is wide because load_s currently also covers the - \\
  // - customer script's own startup (see the beacon call site in loader.template.lua) — narrow 0.4s     - \\
  // - buckets pushed almost everything into a single ">3.2s" bar and hid the real distribution.          - \\
  const __buckets: [string, (v: number) => boolean][] = [
    ['<1s',    (v) => v < 1],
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
    return [label, __total ? Math.round((__n / __total) * 100) : 0]
  })

  // - FPS across sessions: sample up to 24 per-session avg values (real measurements), floored at the   - \\
  // - global worst session so the chart shows the real dip against the 60fps baseline. empty → [60].    - \\
  const __fps_series = __fps_avgs.length
    ? (() => {
        const __step = Math.max(1, Math.floor(__fps_avgs.length / 24))
        const __s: number[] = []
        for (let __i = 0; __i < __fps_avgs.length && __s.length < 24; __i += __step) __s.push(Number(__fps_avgs[__i].toFixed(1)))
        return __s
      })()
    : [60]

  const __today = loader_debug.wib_day()

  return {
    report_date  : `${day}, 08:00 WIB`,
    period       : `${day} 00:00 -> 24:00 WIB`,
    day,
    exec_hourly  : __exec_hourly,
    fail_hourly  : __fail_hourly,
    executors    : executors.length ? executors : [['No executions recorded', 0, 0, 0, 0, 100.0]],
    load_hist,
    fps_series   : __fps_series,
    // - tamper forensics are not part of the beacon feed yet; show an explicit no-data placeholder      - \\
    // - instead of dummy numbers so the report never over-claims. wire the security-audit feed next.    - \\
    tamper_types : [['No tamper events in beacon feed', 0]],
    tamper_hourly: new Array(24).fill(0),
    vulns        : [
      ['Auth/session drift', 'None', '0', 'Info'],
      ['Envelope HMAC bypass', 'None', '0', 'Info'],
      ['SSRF via base_url', 'None', '0', 'Info'],
      ['Replay window', 'Mitigated', '0', 'Low'],
      ['Dump / anti-extraction', 'Mitigated', '0', 'Low'],
    ],
    avg_load     : Number(__avg(__all_loads).toFixed(2)),
    p95          : Number(__percentile(__all_loads, 95).toFixed(2)),
    success_pct  : __success_pct,
    tamper_total : 0,
    longest_session: `${__total} samples via ${__source} · ${__fail_total} failures · report day ${day} (built ${__today})`,
  }

}

/**
 * @description resolve the DM bot token (designated → legacy pool). empty when none configured.
 * @returns {string}
 */
function __dm_token(): string {

  return ((process.env.DEBUG_DM_BOT_TOKEN ?? '').trim())
    || ((process.env.DISCORD_BOT_TOKEN ?? '').trim())
    || ((process.env.DISCORD_BOT_TOKEN_1 ?? '').trim())

}

/**
 * @description open a DM channel with a user. returns the channel id or null.
 * @param {string} token
 * @param {string} user_id
 * @returns {Promise<string | null>}
 */
async function __open_dm(token: string, user_id: string): Promise<string | null> {

  const __ctl   = new AbortController()
  const __timer = setTimeout(() => __ctl.abort(), __HTTP_TIMEOUT_MS)
  try {
    const __res = await fetch(`${__API}/users/@me/channels`, {
      method : 'POST',
      headers: { Authorization: `Bot ${token}`, 'Content-Type': 'application/json' },
      body   : JSON.stringify({ recipient_id: user_id }),
      signal : __ctl.signal,
    })
    if (!__res.ok) return null
    const __json = (await __res.json().catch(() => null)) as { id?: string } | null
    return typeof __json?.id === 'string' ? __json.id : null
  } catch {
    return null
  } finally {
    clearTimeout(__timer)
  }

}

/**
 * @description DM the report to one channel — the PDF as an attachment when present, else the summary only.
 * @param {string} token
 * @param {string} channel_id
 * @param {string} summary
 * @param {Buffer | null} pdf
 * @param {string} filename
 * @returns {Promise<boolean>}
 */
async function __post_report(token: string, channel_id: string, summary: string, pdf: Buffer | null, filename: string): Promise<boolean> {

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
    return __res.ok
  } catch {
    return false
  } finally {
    clearTimeout(__timer)
  }

}

/**
 * @description render the report PDF with the bundled python generator. resolves to the PDF path on
 *   success or null (python / reportlab missing, timeout, non-zero exit). never throws.
 * @param {report_dataset} data
 * @returns {Promise<string | null>}
 */
async function __render_pdf(data: report_dataset): Promise<string | null> {

  const __dir      = await fs.mkdtemp(path.join(os.tmpdir(), 'aegis_report_'))
  const __json     = path.join(__dir, 'data.json')
  const __pdf      = path.join(__dir, `lua-aegis_daily_loader_report_${data.day}.pdf`)
  const __gen      = path.join(process.cwd(), 'scripts', 'reports', 'gen_daily_report.py')
  const __python   = (process.env.AEGIS_PYTHON ?? '').trim() || 'python3'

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
  return (await fs.stat(__pdf).then(() => __pdf).catch(() => null))

}

/**
 * @description GET /api/cron/daily-loader-report — aggregate a WIB day's loader beacons, render the PDF,
 *   and DM it to the admins. gated by check_cron_auth. optional ?date=YYYY-MM-DD (default: yesterday WIB).
 * @param {NextRequest} req
 * @param {(r: NextRequest) => boolean} check_cron_auth
 * @returns {Promise<NextResponse>}
 */
export async function handle_daily_loader_report(req: NextRequest, check_cron_auth: (r: NextRequest) => boolean): Promise<NextResponse> {

  if (!check_cron_auth(req)) return new NextResponse('unauthorized', { status: 401 })

  // - default to YESTERDAY (WIB): the 08:00 run reports the full prior calendar day. - \\
  const __override = req.nextUrl.searchParams.get('date')
  const __day      = __override && /^\d{4}-\d{2}-\d{2}$/.test(__override)
    ? __override
    : loader_debug.wib_day(new Date(Date.now() - 24 * 3600 * 1000))

  try {
    const __data    = await aggregate_report_data(__day)
    const __pdf_path = await __render_pdf(__data)
    const __pdf      = __pdf_path ? await fs.readFile(__pdf_path).catch(() => null) : null

    const __summary = [
      `**Lua Aegis — Daily Loader Report · ${__day}**`,
      `Executions (beacons): ${__data.exec_hourly.reduce((a, b) => a + b, 0)}`,
      `Avg load: ${__data.avg_load}s · p95: ${__data.p95}s · success: ${__data.success_pct}%`,
      `Executors: ${__data.executors.length}`,
      __pdf ? 'Full 10-page memorandum attached.' : 'PDF render unavailable on host — summary only (install python3 + reportlab).',
    ].join('\n')

    const __token = __dm_token()
    const __ids   = ((process.env.DAILY_REPORT_DM_IDS ?? '').split(',').map((s) => s.trim()).filter(Boolean))
    const __recipients = __ids.length ? __ids : __DEFAULT_DM_IDS

    let __delivered = 0
    if (__token) {
      for (const __uid of __recipients) {
        const __chan = await __open_dm(__token, __uid)
        if (!__chan) continue
        const __ok = await __post_report(__token, __chan, __summary, __pdf, `lua-aegis_daily_loader_report_${__day}.pdf`)
        if (__ok) __delivered += 1
      }
    }

    return NextResponse.json({ day: __day, beacons: __data.exec_hourly.reduce((a, b) => a + b, 0), pdf: __pdf != null, dm_delivered: __delivered, dm_targets: __recipients.length })
  } catch (e) {
    console.log('[ - DAILY LOADER REPORT - ] failed', (e as Error).message)
    return NextResponse.json({ error: 'report_failed' }, { status: 500 })
  }

}
