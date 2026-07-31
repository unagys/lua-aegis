import { get_supabase }                 from '@core/database/supabase'
import type { exec_chart_point,
              script_chart_point,
              exec_daily_point,
              top_game_entry,
              reward_pie_stat,
              reward_region_stat }      from '@/models/idx/analytics.models'
import { resolve_place_names,
         resolve_place_universes }      from '@core/database/dal/roblox_places'
import { activity_exec_counts_by_scripts } from '@core/database/dal/activity'
import { execution_resets_for_projects } from '@core/database/dal/execution_resets'
import type { execution_reset_row }       from '@/models/db'

// - analytics DAL — reads from pre-aggregated analytics rollup table - \\
// - activity table is append-only raw log; only scanned for 24h hourly chart - \\
// - rollup rows: one per (project_id, day); bounded growth = projects × retained_days - \\

// - how many top places to resolve → universe before merging down to the top 10 games. wide enough  - \\
// - that a universe whose executions are split across several places still surfaces (e.g. CDID's 3+   - \\
// - places), bounded so a cold Redis cache makes at most this many Roblox api lookups per load.       - \\
const __top_place_candidate_pool = 30

// - result shape kept identical to old DAL so callers don't change - \\
export interface analytics_overview_result {
  total_exec         : number
  active_today       : number
  exec_chart         : exec_chart_point[]
  script_chart       : script_chart_point[]
  daily_chart        : exec_daily_point[]
  top_games          : top_game_entry[]
  platform_pie       : reward_pie_stat[]
  executor_pie       : reward_pie_stat[]
  top_region         : reward_region_stat[]
  hourly_exec_chart  : exec_chart_point[]
  hourly_script_chart: script_chart_point[]
  hourly_daily_chart : exec_daily_point[]
}

// - analytics row shape returned from supabase - \\
interface __analytics_row {
  project_id : string
  day        : string
  exec_count : number
  ffa_count  : number
  by_script  : Record<string, number>
  by_place   : Record<string, number>
  by_region  : Record<string, number>
  by_device  : Record<string, number>
  by_executor: Record<string, number>
}

// - activity row shape for 24h hourly query - \\
interface __activity_hour_row {
  created_at: string
  project_id: string | null
  script_id : string | null
  device    : string | null
  metadata  : Record<string, unknown> | null
}

type __reset_snapshot_row = __analytics_row

function __reset_day(reset: execution_reset_row): string {
  return new Date(reset.reset_at).toISOString().slice(0, 10)
}

function __snapshot_for_project(reset: execution_reset_row, project_id: string): __reset_snapshot_row | null {
  const rows = Array.isArray(reset.analytics_snapshot) ? reset.analytics_snapshot : []
  return (rows.find(row => row.project_id === project_id) as unknown as __reset_snapshot_row | undefined) ?? null
}

function __subtract_map(
  source  : Record<string, number>,
  snapshot: Record<string, number>,
): Record<string, number> {
  return Object.fromEntries(Object.entries(source).map(([key, value]) => [key, Math.max(0, value - (snapshot[key] ?? 0))]))
}

// - classify a device string as mobile or desktop - \\
function __is_mobile_device(device: string | null): boolean {
  if (!device) return false
  const d = device.toLowerCase()
  return d.includes('android') || d.includes('ios') || d.includes('iphone')
      || d.includes('ipad')    || d.includes('mobile')
}

/**
 * @description aggregate analytics for every project owned by an account.
 *   total_exec is all-time; daily charts are zero-filled to 30 days.
 *   hourly charts cover the last 24 rolling hours from activity table.
 * @param {string} owner_id
 * @param {string[]} allowed_project_ids
 * @returns {Promise<analytics_overview_result>}
 */
export async function analytics_for_owner(

  owner_id           : string,
  allowed_project_ids?: string[],

): Promise<analytics_overview_result> {

  const __empty: analytics_overview_result = {
    total_exec         : 0,
    active_today       : 0,
    exec_chart         : [],
    script_chart       : [],
    daily_chart        : [],
    top_games          : [],
    platform_pie       : [],
    executor_pie       : [],
    top_region         : [],
    hourly_exec_chart  : __build_empty_hourly_exec(),
    hourly_script_chart: __build_empty_hourly_script(),
    hourly_daily_chart : __build_empty_hourly_daily(),
  }

  // - step 1: projects + scripts for this account in one joined query - \\
  // - script_id is always set on exec rows; project_id can be null on older rows - \\
  const { data: project_rows } = await get_supabase()
    .from('projects')
    .select('id, scripts(id)')
    .eq('owner_id', owner_id)

  const project_ids: string[] = (project_rows ?? [])
    .map((r: { id: string }) => r.id)
    .filter(id => !allowed_project_ids || allowed_project_ids.includes(id))
  if (project_ids.length === 0) return __empty

  const script_ids: string[] = (project_rows ?? []).flatMap(
    (r: { id: string; scripts?: { id: string }[] }) => project_ids.includes(r.id) ? (r.scripts ?? []).map(s => s.id) : [],
  )

  const __thirty_days_ago = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000)
    .toISOString().slice(0, 10)
  const __today    = new Date().toISOString().slice(0, 10)
  const __from_24h = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString()

  // - step 2: parallel chart, activity, and reset-boundary queries - \\
  const [
    { data: chart_rows },
    { data: hour_rows, error: hour_error },
    reset_rows,
  ] = await Promise.all([

    // - last 30 days: full row for chart + dimension breakdown - \\
    get_supabase()
      .from('analytics')
      .select('project_id, day, exec_count, ffa_count, by_script, by_place, by_region, by_device, by_executor')
      .in('project_id', project_ids)
      .gte('day', __thirty_days_ago)
      .order('day', { ascending: true }),

    // - last 24h hourly chart from hot activity tier - \\
    script_ids.length
      ? get_supabase()
          .from('activity')
          .select('created_at, project_id, script_id, device, metadata')
          .in('script_id', script_ids)
          .eq('kind', 'exec')
          .gte('created_at', __from_24h)
      : Promise.resolve({ data: [], error: null }),

    // - reset boundaries reconcile counts against "Clear executions". the execution_resets table +   - \\
    // - its RPCs ship in migration 116; if that migration isn't applied yet the query errors, so treat - \\
    // - it as "no resets" (matches how every other 116 caller does `.catch(fallback)`) instead of      - \\
    // - throwing and 500-ing the whole analytics overview.                                              - \\
    execution_resets_for_projects(owner_id, project_ids).catch(() => [] as execution_reset_row[]),

  ])

  if (hour_error) console.log('[ - ANALYTICS - ] hourly query error:', hour_error.message)
  else            console.log('[ - ANALYTICS - ] hourly rows found:', (hour_rows ?? []).length, '| scripts:', script_ids.length)

  // - all-time total_exec (recent + archived) and active_today (today's daily row) - \\
  const __script_counts = await activity_exec_counts_by_scripts(script_ids)
  const total_exec      = Array.from(__script_counts.values()).reduce((sum, count) => sum + count, 0)
  let active_today = 0

  const __script_projects = new Map<string, string>()
  for (const project of (project_rows ?? []) as { id: string; scripts?: { id: string }[] }[]) {
    for (const script of project.scripts ?? []) __script_projects.set(script.id, project.id)
  }

  const __project_resets = new Map<string, execution_reset_row>()
  const __script_resets  = new Map<string, execution_reset_row>()
  for (const reset of reset_rows) {
    if (reset.scope_type !== 'script') {
      for (const project_id of project_ids) {
        if (!__project_resets.has(project_id) && (reset.scope_type === 'workspace' || reset.project_id === project_id)) {
          __project_resets.set(project_id, reset)
        }
      }
    }
    for (const script_id of script_ids) {
      const project_id = __script_projects.get(script_id)
      if (!project_id || __script_resets.has(script_id)) continue
      if (reset.scope_type === 'workspace' || reset.project_id === project_id && (reset.scope_type === 'project' || reset.script_id === script_id)) {
        __script_resets.set(script_id, reset)
      }
    }
  }

  // - build day_map from 30-day chart rows - \\
  const day_map = new Map<string, {
    total    : number
    ffa      : number
    dk       : number
    mbl      : number
    by_script: Map<string, number>
  }>()

  const place_map    = new Map<string, number>()
  const region_map   = new Map<string, number>()
  const device_map   = new Map<string, number>()
  const executor_map = new Map<string, number>()

  for (const row of (chart_rows ?? []) as __analytics_row[]) {

    const project_reset = __project_resets.get(row.project_id)
    const snapshot      = project_reset ? __snapshot_for_project(project_reset, row.project_id) : null
    const before_reset  = project_reset ? row.day < __reset_day(project_reset) : false
    const on_reset_day  = project_reset ? row.day === __reset_day(project_reset) : false

    const exec_count_raw = before_reset ? 0 : Math.max(0, row.exec_count - (on_reset_day ? snapshot?.exec_count ?? 0 : 0))
    const ffa_count_raw  = before_reset ? 0 : Math.max(0, row.ffa_count  - (on_reset_day ? snapshot?.ffa_count  ?? 0 : 0))
    const by_place    = before_reset ? {} : __subtract_map(row.by_place    ?? {}, on_reset_day ? snapshot?.by_place    ?? {} : {})
    const by_region   = before_reset ? {} : __subtract_map(row.by_region   ?? {}, on_reset_day ? snapshot?.by_region   ?? {} : {})
    const by_device   = before_reset ? {} : __subtract_map(row.by_device   ?? {}, on_reset_day ? snapshot?.by_device   ?? {} : {})
    const by_executor = before_reset ? {} : __subtract_map(row.by_executor ?? {}, on_reset_day ? snapshot?.by_executor ?? {} : {})
    const by_script: Record<string, number> = {}

    // - script-scope resets adjust by_script but are excluded from __project_resets, so they never - \\
    // - move the day total (exec_count). accumulate the script-scope delta and fold it into the    - \\
    // - total below, so the stacked-by-script chart and the total line stay reconciled. every       - \\
    // - execution increments exec_count and by_script by 1 alike, so they share the same unit.       - \\
    let __script_scope_delta = 0
    for (const [script_id, count] of Object.entries(row.by_script ?? {})) {
      const reset           = __script_resets.get(script_id)
      const reset_snapshot  = reset ? __snapshot_for_project(reset, row.project_id) : null
      const script_before   = reset ? row.day < __reset_day(reset) : false
      const script_same_day = reset ? row.day === __reset_day(reset) : false
      const adjusted        = script_before ? 0 : Math.max(0, count - (script_same_day ? reset_snapshot?.by_script?.[script_id] ?? 0 : 0))
      by_script[script_id]  = adjusted
      if (reset?.scope_type === 'script') __script_scope_delta += (count - adjusted)
    }

    const exec_count = Math.max(0, exec_count_raw - __script_scope_delta)
    // - ffa is a subset of exec_count with no per-script split; clamp so a script reset can never - \\
    // - leave the ffa line above the (now lower) total line.                                       - \\
    const ffa_count  = Math.min(ffa_count_raw, exec_count)

    if (!day_map.has(row.day)) {
      day_map.set(row.day, { total: 0, ffa: 0, dk: 0, mbl: 0, by_script: new Map() })
    }
    const bucket = day_map.get(row.day)!
    bucket.total += exec_count
    bucket.ffa   += ffa_count
    if (row.day === __today) active_today += exec_count

    // - split desktop vs mobile from by_device; fall back to exec_count as desktop if no device data - \\
    let row_dk = 0, row_mbl = 0
    for (const [dev, cnt] of Object.entries(by_device)) {
      if (__is_mobile_device(dev)) row_mbl += cnt
      else                         row_dk  += cnt
    }
    if (row_dk + row_mbl === 0 && exec_count > 0) row_dk = exec_count
    bucket.dk  += row_dk
    bucket.mbl += row_mbl

    for (const [k, v] of Object.entries(by_script))   bucket.by_script.set(k, (bucket.by_script.get(k) ?? 0) + v)
    for (const [k, v] of Object.entries(by_place))    place_map.set(k,    (place_map.get(k)    ?? 0) + v)
    for (const [k, v] of Object.entries(by_region))   region_map.set(k,   (region_map.get(k)   ?? 0) + v)
    for (const [k, v] of Object.entries(by_device))   device_map.set(k,   (device_map.get(k)   ?? 0) + v)
    for (const [k, v] of Object.entries(by_executor)) executor_map.set(k, (executor_map.get(k) ?? 0) + v)

  }

  // - zero-fill 30 days so frontend slices always produce a full range - \\
  const filled_days: [string, { total: number; ffa: number; dk: number; mbl: number; by_script: Map<string, number> }][] = []
  for (let i = 29; i >= 0; i--) {
    const day = new Date(Date.now() - i * 86400 * 1000).toISOString().slice(0, 10)
    filled_days.push([day, day_map.get(day) ?? { total: 0, ffa: 0, dk: 0, mbl: 0, by_script: new Map() }])
  }

  // - exec_chart: desktop vs mobile per day from by_device rollup (30 zero-filled points) - \\
  const exec_chart: exec_chart_point[] = filled_days.map(([day, bucket]) => ({
    t_unix : Math.floor(new Date(day + 'T00:00:00Z').getTime() / 1000),
    desktop: bucket.dk,
    mobile : bucket.mbl,
  }))

  // - script_chart: per-script counts keyed by sc_<uuid_no_dashes> per day - \\
  const script_chart: script_chart_point[] = filled_days.map(([day, bucket]) => {
    const point: Record<string, number> = {
      t_unix: Math.floor(new Date(day + 'T00:00:00Z').getTime() / 1000),
    }
    for (const [script_id, count] of bucket.by_script) {
      point[`sc_${script_id.replace(/-/g, '')}`] = count
    }
    return point as script_chart_point
  })

  // - daily_chart: total vs ffa per day (30 zero-filled points) - \\
  const daily_chart: exec_daily_point[] = filled_days.map(([day, bucket]) => ({
    date  : new Date(day + 'T00:00:00Z')
              .toLocaleDateString('en-GB', { day: '2-digit', month: 'short', timeZone: 'UTC' }),
    total : bucket.total,
    unique: bucket.ffa,
  }))

  // - build 24-hourly charts from raw activity rows - \\
  const { hourly_exec_chart, hourly_script_chart, hourly_daily_chart } =
    __build_hourly_charts(((hour_rows ?? []) as __activity_hour_row[]).filter(row => {
      if (!row.script_id) return true
      const reset = __script_resets.get(row.script_id)
      return !reset || new Date(row.created_at).getTime() >= new Date(reset.reset_at).getTime()
    }))

  // - top_games: dedupe by Roblox UNIVERSE (game), not place. one universe has many places —          - \\
  // - e.g. CDID = "Jawa Timur" + "Car Driving Indonesia" + "Seasonal Map", and "Grow a Garden 2" runs  - \\
  // - across several places — so grouping by place_id double-counts the same game. resolve a wider      - \\
  // - candidate pool of places → universe, merge counts per universe (root_place_id drives the icon),   - \\
  // - then take the top 10. places that don't resolve (Redis/api down, non-numeric) keep their legacy   - \\
  // - per-place row via resolve_place_names so the widget never regresses.                              - \\
  const __top_place_entries = Array.from(place_map.entries())
    .sort(([, a], [, b]) => b - a)
    .slice(0, __top_place_candidate_pool)

  const __uni_map = await resolve_place_universes(__top_place_entries.map(([id]) => id))

  // - merge: resolved places collapse into one bucket per universe_id; unresolved stay per-place. - \\
  const __game_buckets = new Map<string, { name: string | null; pid: number; count: number; place_id: string }>()
  for (const [place_id, count] of __top_place_entries) {
    const __uni = __uni_map.get(place_id)
    if (__uni) {
      const __key = `u:${__uni.universe_id}`
      const __cur = __game_buckets.get(__key)
      if (__cur) __cur.count += count
      else       __game_buckets.set(__key, { name: __uni.name, pid: __uni.root_place_id, count, place_id })
    } else {
      __game_buckets.set(`p:${place_id}`, { name: null, pid: Number(place_id), count, place_id })
    }
  }

  const __ranked = Array.from(__game_buckets.values())
    .sort((a, b) => b.count - a.count)
    .slice(0, 10)

  // - legacy place-name lookup only for the unresolved fallback rows that made the top 10 - \\
  const __fallback_pids  = __ranked.filter(g => g.name == null).map(g => g.place_id)
  const __place_name_map = __fallback_pids.length
    ? await resolve_place_names(__fallback_pids)
    : new Map<string, string>()

  const top_games: top_game_entry[] = __ranked.map((g) => ({
    name : g.name ?? __place_name_map.get(g.place_id) ?? `Place #${g.place_id}`,
    count: g.count,
    pid  : g.pid,
  }))

  // - platform_pie: device distribution - \\
  const platform_pie: reward_pie_stat[] = Array.from(device_map.entries())
    .sort(([, a], [, b]) => b - a)
    .map(([name, value]) => ({ name, value }))

  // - executor_pie: top 5 executors - \\
  const executor_pie: reward_pie_stat[] = Array.from(executor_map.entries())
    .sort(([, a], [, b]) => b - a)
    .slice(0, 5)
    .map(([name, value]) => ({ name, value }))

  // - top_region: top 10 regions - \\
  const top_region: reward_region_stat[] = Array.from(region_map.entries())
    .sort(([, a], [, b]) => b - a)
    .slice(0, 10)
    .map(([region, count]) => ({ region, count }))

  return {
    total_exec,
    active_today,
    exec_chart,
    script_chart,
    daily_chart,
    top_games,
    platform_pie,
    executor_pie,
    top_region,
    hourly_exec_chart,
    hourly_script_chart,
    hourly_daily_chart,
  }

}

// !!! hourly chart builders !!! \\

/**
 * @description build 24-point hourly charts from raw activity rows (last 24h).
 *   zero-fills hours with no executions so the x-axis is always a full 24-slot range.
 * @param {__activity_hour_row[]} rows
 * @returns {{ hourly_exec_chart, hourly_script_chart, hourly_daily_chart }}
 */
function __build_hourly_charts(rows: __activity_hour_row[]): {
  hourly_exec_chart  : exec_chart_point[]
  hourly_script_chart: script_chart_point[]
  hourly_daily_chart : exec_daily_point[]
} {

  // - floor to current hour boundary (seconds) - \\
  const now_hour_ts = Math.floor(Date.now() / 3_600_000) * 3600

  const exec_bucket   = new Map<number, { dk: number; mbl: number; total: number; ffa: number }>()
  const script_bucket = new Map<number, Map<string, number>>()

  for (const row of rows) {
    const ts        = Math.floor(new Date(row.created_at).getTime() / 3_600_000) * 3600
    const is_ffa    = (row.metadata as Record<string, unknown> | null)?.ffa === true
    const is_mobile = __is_mobile_device(row.device)

    const eb = exec_bucket.get(ts) ?? { dk: 0, mbl: 0, total: 0, ffa: 0 }
    eb.total++
    if (is_ffa)    eb.ffa++
    if (is_mobile) eb.mbl++
    else           eb.dk++
    exec_bucket.set(ts, eb)

    if (row.script_id) {
      const sm = script_bucket.get(ts) ?? new Map<string, number>()
      sm.set(row.script_id, (sm.get(row.script_id) ?? 0) + 1)
      script_bucket.set(ts, sm)
    }
  }

  const hourly_exec_chart  : exec_chart_point[]   = []
  const hourly_script_chart: script_chart_point[] = []
  const hourly_daily_chart : exec_daily_point[]   = []

  for (let i = 23; i >= 0; i--) {
    const ts  = now_hour_ts - i * 3600
    const eb  = exec_bucket.get(ts) ?? { dk: 0, mbl: 0, total: 0, ffa: 0 }
    const sm  = script_bucket.get(ts) ?? new Map<string, number>()
    const lbl = new Date(ts * 1000).toLocaleTimeString('en-GB', {
      hour: '2-digit', minute: '2-digit', timeZone: 'UTC',
    })

    hourly_exec_chart.push({ t_unix: ts, desktop: eb.dk, mobile: eb.mbl })

    const sp: Record<string, number> = { t_unix: ts }
    for (const [script_id, count] of sm) {
      sp[`sc_${script_id.replace(/-/g, '')}`] = count
    }
    hourly_script_chart.push(sp as script_chart_point)

    hourly_daily_chart.push({ date: lbl, ts, total: eb.total, unique: eb.ffa })
  }

  return { hourly_exec_chart, hourly_script_chart, hourly_daily_chart }

}

function __build_empty_hourly_exec(): exec_chart_point[] {
  const now_hour_ts = Math.floor(Date.now() / 3_600_000) * 3600
  return Array.from({ length: 24 }, (_, i) => ({
    t_unix : now_hour_ts - (23 - i) * 3600,
    desktop: 0,
    mobile : 0,
  }))
}

function __build_empty_hourly_script(): script_chart_point[] {
  const now_hour_ts = Math.floor(Date.now() / 3_600_000) * 3600
  return Array.from({ length: 24 }, (_, i) => ({ t_unix: now_hour_ts - (23 - i) * 3600 }))
}

function __build_empty_hourly_daily(): exec_daily_point[] {
  const now_hour_ts = Math.floor(Date.now() / 3_600_000) * 3600
  return Array.from({ length: 24 }, (_, i) => {
    const ts = now_hour_ts - (23 - i) * 3600
    return {
      date  : new Date(ts * 1000).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'UTC' }),
      ts,
      total : 0,
      unique: 0,
    }
  })
}

/**
 * @description per-day execution counts for ONE script, read straight off the daily rollup. narrow
 *   select (day + by_script only) and no activity scan, so the cost is one indexed range read over a
 *   project's rollup rows. missing days are simply absent — the caller zero-fills.
 * @param {string} project_id
 * @param {string} script_id
 * @param {string} from_day - inclusive ISO date 'YYYY-MM-DD'.
 * @param {string} to_day - inclusive ISO date 'YYYY-MM-DD'.
 * @returns {Promise<Map<string, number>>} day -> executions
 */
export async function analytics_script_daily(
  project_id: string,
  script_id : string,
  from_day  : string,
  to_day    : string,
): Promise<Map<string, number>> {

  const { data, error } = await get_supabase()
    .from('analytics')
    .select('day, by_script')
    .eq('project_id', project_id)
    .gte('day', from_day)
    .lte('day', to_day)
    .order('day', { ascending: true })

  if (error) throw error

  const __out = new Map<string, number>()
  for (const __row of (data as { day: string; by_script: Record<string, number> | null }[] | null) ?? []) {
    __out.set(__row.day, __row.by_script?.[script_id] ?? 0)
  }

  return __out

}
