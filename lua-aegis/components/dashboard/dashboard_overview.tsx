'use client'

// - overview dashboard VIEW — presentational. owns UI tab-state + all chart derivations + the JSX. - \\
// - NO data fetching, NO session: receives everything via props so it can be rendered by both the   - \\
// - real dashboard container (live data, app/(dashboard)/dashboard/page.tsx) AND the marketing hero  - \\
// - preview (mock data, components/marketing/dashboard_preview.tsx) — single source of truth, zero    - \\
// - drift. charts rendered with the bklit chart engine (visx + motion) ported into components/charts/*. - \\
import { useState, useMemo, useCallback, useEffect } from 'react'
import Image                            from 'next/image'
import { AreaChart, Area }              from '@/components/charts/area-chart'
import { AreaChartLoading }             from '@/components/charts/area-chart-loading'
import { BarChart }                     from '@/components/charts/bar-chart'
import { BarChartLoading }              from '@/components/charts/bar-chart-loading'
import { Bar }                          from '@/components/charts/bar'
import { BarXAxis }                     from '@/components/charts/bar-x-axis'
import { RingChart }                    from '@/components/charts/ring-chart'
import { RingChartLoading }             from '@/components/charts/ring-chart-loading'
import type { RingData }                from '@/components/charts/ring-context'
import { ChoroplethChart,
         ChoroplethChartLoading,
         ChoroplethFeatureComponent,
         ChoroplethTooltip,
         ChoroplethZoomControls }       from '@/components/charts/choropleth'
import type { ChoroplethFeature,
              ChoroplethFeatureProperties } from '@/components/charts/choropleth'
import { Grid }                         from '@/components/charts/grid'
import { XAxis }                        from '@/components/charts/x-axis'
import { ChartTooltip }                 from '@/components/charts/tooltip'
import { PieChart }                     from '@/components/charts/pie-chart'
import { PieChartLoading }              from '@/components/charts/pie-chart-loading'
import { PieCenter }                    from '@/components/charts/pie-center'
import { PieTooltip }                   from '@/components/charts/pie-tooltip'
import { StaticChartPreviewProvider }   from '@/components/charts/static-chart-preview-context'
import type { FeatureCollection, Geometry } from 'geojson'
import world_geo                        from '@/data/globe.json'
import { cn }                           from '@/lib/utils'
import { GraphNewUp,
         AltArrowUp,
         AltArrowDown,
         InfoCircle,
         DangerCircle,
         DangerTriangle,
         Global,
         Devices,
         Cpu,
         Gamepad }                      from '@solar-icons/react'
import type { IconProps }               from '@solar-icons/react'
import type { ComponentType }           from 'react'
import { Card }                         from '@hui-component/card'
import { Tabs }                         from '@hui-component/tabs'
import { Skeleton }                     from '@hui-component/skeleton'
import { ProgressBar }                  from '@hui-component/progress'
import { Table }                         from '@hui-component/table'
import type { analytics_overview_response,
              top_executor_entry,
              top_game_entry,
              exec_daily_point,
              server_status_entry,
              account_project,
              announcement_item }       from '@/models'

// !!! PROPS !!! \\

// - presentational interface: every input the view needs comes through here. the real dashboard - \\
// - container supplies live data; the hero preview supplies curated mock data of the same shape.  - \\
export interface DashboardOverviewProps {
  overview      : analytics_overview_response | null
  projects      : account_project[]
  announcements : announcement_item[]
  game_icons    : Record<string, string>
  loading       : boolean
  // - preview-only: render the fixed desktop grid (4-col cards / 3-col rows) regardless of viewport, - \\
  // -  so the marketing hero can scale a true desktop layout down to any screen. default off = the    - \\
  // -  real dashboard stays fully responsive.                                                          - \\
  force_desktop?: boolean
  // - preview-only: auto-cycle the chart period + script-execution tabs on a timer, so the marketing - \\
  // -  hero shows the dashboard "playing" itself. default off = the real dashboard never self-drives.  - \\
  demo?         : boolean
  header_action?: React.ReactNode
}

// !!! TYPES !!! \\

// - lightweight series descriptor — label + color per dataKey. replaces the old shadcn - \\
// - ChartConfig now that the recharts wrapper is gone.                                   - \\
interface series_meta {
  label: string
  color: string
}
type series_config = Record<string, series_meta>

// !!! PALETTES !!! \\

const __exec_series: series_config = {
  desktop: { label: 'Desktop', color: '#3b82f6' },
  mobile : { label: 'Mobile',  color: '#06b6d4' },
}

// - script line palette — cycles through for n scripts - \\
const __script_palette = [
  '#3b82f6', '#06b6d4', '#f59e0b', '#8b5cf6', '#f43f5e',
  '#3b82f6', '#a78bfa', '#34d399', '#fb923c', '#e879f9',
]

const __pie_platform_colors = ['#3b82f6', '#06b6d4']
const __pie_exec_colors     = ['#3b82f6', '#06b6d4', '#f59e0b', '#8b5cf6', '#6b7280']

// !!! TOOLTIP CONTENT !!! \\

/**
 * @description custom tooltip body for the execution area chart — lists the top executors
 *   for the hovered slot above the per-platform breakdown and a total. styled with the
 *   shared bklit tooltip color tokens so it matches the engine's TooltipBox chrome.
 * @param point    - hovered data row ({ date, desktop, mobile })
 * @param exec_top - top executors keyed by unix-second timestamp
 * @returns {JSX.Element}
 */
function ExecTooltipBody({
  point,
  exec_top,
}: {
  point   : Record<string, unknown>
  exec_top: Record<string, top_executor_entry[]>
}) {

  const date    = point.date instanceof Date ? point.date : new Date(point.date as number)
  const t_unix  = Math.floor(date.getTime() / 1000)
  const top     = exec_top[String(t_unix)] ?? []
  const desktop = Number(point.desktop ?? 0)
  const mobile  = Number(point.mobile  ?? 0)
  const total   = desktop + mobile

  return (
    <div className="px-3 py-2.5 text-xs min-w-[160px]">
      {top.length > 0 && (
        <div className="flex flex-col gap-1 pb-2 mb-2 border-b border-foreground/[0.08]">
          {top.map(e => (
            <div key={e.executor} className="flex items-center justify-between gap-4">
              <span className="text-chart-tooltip-muted">{e.executor}</span>
              <span className="font-medium text-chart-tooltip-foreground tabular-nums">
                {e.total}<span className="font-normal text-chart-tooltip-muted">x</span>
              </span>
            </div>
          ))}
        </div>
      )}
      <div className="flex flex-col gap-1.5">
        {[{ k: 'mobile', v: mobile }, { k: 'desktop', v: desktop }].map(row => (
          <div key={row.k} className="flex items-center gap-2">
            <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ background: __exec_series[row.k].color }} />
            <span className="text-chart-tooltip-muted">{__exec_series[row.k].label}</span>
            <span className="ml-auto font-medium text-chart-tooltip-foreground tabular-nums">
              {row.v.toLocaleString()}
            </span>
          </div>
        ))}
      </div>
      <div className="flex items-center border-t border-foreground/[0.08] pt-1.5 mt-1.5 text-chart-tooltip-muted">
        Total
        <span className="ml-auto font-medium text-chart-tooltip-foreground tabular-nums">{total.toLocaleString()}</span>
      </div>
    </div>
  )
}

// !!! PIE LEGEND !!! \\

/**
 * @description small legend row for pie charts — takes the bklit pie data shape directly
 * @param {{ items: { label: string; value: number; color: string }[] }} props
 * @returns {JSX.Element}
 */
function PieLegend({ items }: { items: { label: string; value: number; color: string }[] }) {

  const total = items.reduce((s, i) => s + i.value, 0)

  return (
    <div className="flex flex-col gap-1.5 mt-3">
      {items.map(item => (
        <div key={item.label} className="flex items-center gap-2 text-xs">
          <span className="w-2 h-2 rounded-[2px] shrink-0" style={{ background: item.color }} />
          <span className="text-foreground/60 flex-1">{item.label}</span>
          <span className="font-medium text-foreground">{item.value.toLocaleString()}</span>
          <span className="text-foreground/35 w-10 text-right">
            {total > 0 ? `${((item.value / total) * 100).toFixed(1)}%` : '—'}
          </span>
        </div>
      ))}
    </div>
  )
}

// !!! CHART EMPTY STATE !!! \\

/**
 * @description placeholder shown when a chart card has no rows yet. fills the card content box so
 *   it stays optically centred, and holds the minimum height of the chart it replaces so the grid
 *   never reflows once real data lands.
 * @param {{ icon: ComponentType<IconProps>; title: string; hint: string; className?: string }} props
 * @returns {JSX.Element}
 */
function ChartEmptyState({
  icon    : IconGlyph,
  title,
  hint,
  className,
}: {
  icon      : ComponentType<IconProps>
  title     : string
  hint      : string
  className?: string
}) {

  return (
    <div className={cn('flex flex-1 flex-col items-center justify-center gap-2.5 text-center', className)}>
      <IconGlyph size={22} color="currentColor" className="text-foreground/25" />
      <div className="flex flex-col gap-1 max-w-[220px]">
        <span className="text-xs font-medium text-foreground/55">{title}</span>
        <span className="text-[11px] leading-relaxed text-foreground/30">{hint}</span>
      </div>
    </div>
  )
}

// !!! HELPERS !!! \\

/**
 * @description fill hourly slots from today's local midnight to the current hour.
 *   always ends at the current hour so the chart visually reaches "now".
 * @param {{ ts?: number; total: number; unique: number }[]} points
 * @returns {{ ts: number; total: number; unique: number }[]}
 */
function __fill_24h_slots(
  points: { ts?: number; total: number; unique: number }[],
): { ts: number; total: number; unique: number }[] {

  const __midnight    = new Date()
  __midnight.setHours(0, 0, 0, 0)
  const __midnight_ts = Math.floor(__midnight.getTime() / 1000)
  const __now_hour_ts = Math.floor(Date.now() / 3_600_000) * 3600
  const __map         = new Map(points.filter(p => p.ts != null).map(p => [p.ts!, p]))
  const __result: { ts: number; total: number; unique: number }[] = []

  for (let ts = __midnight_ts; ts <= __now_hour_ts; ts += 3600) {
    const __hit = __map.get(ts)
    __result.push({ ts: ts, total: __hit?.total ?? 0, unique: __hit?.unique ?? 0 })
  }

  return __result

}

// - intraday (24h) uses local time HH:mm; multi-day uses UTC date (timestamps are midnight UTC) - \\
const __hm_fmt         = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit' })
const __intraday_label = (ts: number) => __hm_fmt.format(new Date(ts * 1000))
// - x-axis tick label for the 24h exec/script charts: local HH:mm instead of a date - \\
const __hour_tick      = (d: Date)    => __hm_fmt.format(d)

// !!! VIEW !!! \\

/**
 * @description overview analytics view — stat cards, execution/script charts, daily activity,
 *   platform + executor pies, top-region choropleth, top games. presentational only: all data
 *   arrives via props; the local state here is purely UI (period / chart-type tabs that re-slice
 *   the already-loaded data). rendered by the dashboard container and the hero preview alike.
 * @param {DashboardOverviewProps} props
 * @returns {JSX.Element}
 */
export function DashboardOverview({
  overview,
  projects,
  announcements,
  game_icons,
  loading,
  force_desktop = false,
  demo = false,
  header_action,
}: DashboardOverviewProps) {

  const [chart_inner,  set_chart_inner]  = useState<'chart' | 'scripts'>('chart')
  const [period,       set_period]       = useState<'24h' | '7d' | '30d'>('30d')
  const [daily_period, set_daily_period] = useState<'24h' | '7d'>('7d')

  // - demo mode (marketing hero only): self-cycle the execution-chart period + the chart/scripts tab - \\
  // -  so the preview animates through "period execution day" and "script execution" on its own. the   - \\
  // -  two intervals run at different cadences so the switches don't move in lockstep.                  - \\
  useEffect(() => {

    if (!demo) return

    const __periods: Array<'24h' | '7d' | '30d'> = ['30d', '7d', '24h']
    let __pi = 0
    const __p_id = setInterval(() => { __pi = (__pi + 1) % __periods.length; set_period(__periods[__pi]) }, 4_000)
    const __c_id = setInterval(() => set_chart_inner(c => c === 'chart' ? 'scripts' : 'chart'), 6_500)

    return () => { clearInterval(__p_id); clearInterval(__c_id) }

  }, [demo])

  // - responsive grid classes, or the fixed desktop grid when force_desktop (hero preview). - \\
  const __cards_grid = force_desktop ? 'grid grid-cols-4 gap-3' : 'grid grid-cols-2 xl:grid-cols-4 gap-3'
  const __row_grid   = force_desktop ? 'grid grid-cols-3 gap-4' : 'grid grid-cols-1 xl:grid-cols-3 gap-4'
  const __col_span2  = force_desktop ? 'col-span-2'             : 'xl:col-span-2'

  const exec_chart          = overview?.execution_chart     ?? []
  const script_chart        = overview?.script_chart        ?? []
  const exec_top            = overview?.top_executors        ?? {}
  const stats               = overview?.stats
  const platform_pie        = overview?.platform_pie        ?? []
  const executor_pie        = overview?.executor_pie        ?? []
  const top_region          = overview?.top_region          ?? []
  const daily_chart         = overview?.daily_chart         ?? []
  const top_games           = overview?.top_games           ?? []
  const hourly_exec_chart   = overview?.hourly_exec_chart   ?? []
  const hourly_script_chart = overview?.hourly_script_chart ?? []
  const hourly_daily_chart  = overview?.hourly_daily_chart  ?? []

  const __mock_server_status: server_status_entry[] = [
    { region: 'Asia/Singapore', load_pct: 63, req_s: 0,  active: 0, status: 'online'   },
    { region: 'Asia/Jakarta',   load_pct: 41, req_s: 0,  active: 0, status: 'online'   },
    { region: 'US/West',        load_pct: 28, req_s: 0,  active: 0, status: 'online'   },
    { region: 'EU/Amsterdam',   load_pct: 87, req_s:  0,  active: 0, status: 'degraded' },
  ]

  const server_status: server_status_entry[] =
    overview?.server_status?.length
      ? overview.server_status
      : __mock_server_status

  // - derive period-sliced chart data (24h uses hourly; others slice the zero-filled 30-day array). - \\
  // - memoized so the animated bklit charts keep a stable `data` reference between 60s polls and    - \\
  // - don't replay their entrance animation on unrelated re-renders (tab switch, icon/poll arrival). - \\
  const exec_data = useMemo(
    () => period === '24h' ? hourly_exec_chart : period === '7d' ? exec_chart.slice(-7) : exec_chart.slice(-30),
    [period, hourly_exec_chart, exec_chart],
  )

  const script_data = useMemo(
    () => period === '24h' ? hourly_script_chart : period === '7d' ? script_chart.slice(-7) : script_chart.slice(-30),
    [period, hourly_script_chart, script_chart],
  )

  const daily_data = useMemo(
    () => daily_period === '24h' ? __fill_24h_slots(hourly_daily_chart) : daily_chart.slice(-7),
    [daily_period, hourly_daily_chart, daily_chart],
  )
  const __daily_now_ts = daily_period === '24h' && daily_data.length > 0 ? daily_data[daily_data.length - 1]?.ts : undefined

  // - choropleth: enrich the world GeoJSON (data/globe.json — Natural Earth w/ ISO_A2) with the    - \\
  // - per-country execution counts, matched on the Cloudflare CF-IPCountry alpha-2 code ("XX" =     - \\
  // - unknown is dropped). each feature carries `value` (count) + `name` for fill + tooltip.        - \\
  const region_max   = useMemo(() => Math.max(1, ...top_region.map(r => r.count)), [top_region])
  const region_total = useMemo(() => top_region.reduce((s, r) => s + r.count, 0), [top_region])

  const choropleth_fc = useMemo<FeatureCollection<Geometry, ChoroplethFeatureProperties>>(() => {
    const counts = new Map(top_region.filter(r => r.region && r.region !== 'XX').map(r => [r.region, r.count]))
    const fc     = world_geo as unknown as FeatureCollection<Geometry, Record<string, unknown>>
    return {
      type    : 'FeatureCollection',
      features: fc.features.map(f => {
        const props = (f.properties ?? {}) as Record<string, unknown>
        const iso   = props.ISO_A2 as string | undefined
        return {
          ...f,
          properties: {
            ...props,
            value: iso ? (counts.get(iso) ?? 0) : 0,
            name : (props.NAME ?? props.ADMIN ?? '') as string,
          },
        }
      }),
    }
  }, [top_region])

  // - sequential blue ramp keyed on count; countries with no executions stay a faint outline. - \\
  const region_color = useCallback((feature: ChoroplethFeature) => {
    const v = Number((feature.properties as { value?: number })?.value ?? 0)
    if (v <= 0) return 'color-mix(in oklab, var(--foreground) 7%, transparent)'
    const t = Math.min(1, v / region_max)
    return `color-mix(in oklab, #3b82f6 ${Math.round(28 + t * 72)}%, transparent)`
  }, [region_max])

  // - feature title: country name + its share of all executions (e.g. "Indonesia (28.1%)"). - \\
  const region_label = useCallback((feature: ChoroplethFeature) => {
    const name = String((feature.properties as { name?: string })?.name || 'Unknown')
    const val  = Number((feature.properties as { value?: number })?.value ?? 0)
    const pct  = region_total > 0 ? (val / region_total) * 100 : 0
    return `${name} (${pct.toFixed(1)}%)`
  }, [region_total])
  const daily_total  = daily_data.reduce((s, d) => s + d.total, 0)
  const daily_unique = daily_data.reduce((s, d) => s + d.unique, 0)

  // - build script line config dynamically from project scripts - \\
  const scripts_line_config = useMemo<series_config>(() => {
    const all_scripts = projects.flatMap(p => p.scripts)
    return Object.fromEntries(
      all_scripts.map((s, i) => [
        `sc_${s.uuid.replace(/-/g, '')}`,
        { label: s.name, color: __script_palette[i % __script_palette.length] },
      ])
    )
  }, [projects])

  // - normalize script data: fill missing script keys with 0 so the engine draws a continuous
  //   stroke. for multi-day periods also trim leading all-zero rows so the chart fills from left. - \\
  const trimmed_script_data = useMemo(() => {
    const keys = Object.keys(scripts_line_config)
    if (!keys.length) return script_data

    const filled = script_data.map(pt => {
      const p: Record<string, number> = { t_unix: pt.t_unix }
      for (const k of keys) p[k] = ((pt as Record<string, number>)[k] ?? 0)
      return p as typeof pt
    })

    if (period === '24h') return filled
    const first = filled.findIndex(pt => keys.some(k => pt[k] > 0))
    if (first <= 0) return filled
    return filled.slice(Math.max(0, first - 1))
  }, [script_data, scripts_line_config, period])

  // - bklit-shaped data: time series use a Date x-key; bars use a pre-formatted string label. - \\
  const exec_bklit = useMemo(
    () => exec_data.map(d => ({ date: new Date(d.t_unix * 1000), desktop: d.desktop, mobile: d.mobile })),
    [exec_data],
  )

  const script_bklit = useMemo(
    () => trimmed_script_data.map(d => {
      const row: Record<string, unknown> = { date: new Date((d.t_unix as number) * 1000) }
      for (const k of Object.keys(scripts_line_config)) row[k] = (d as Record<string, number>)[k] ?? 0
      return row
    }),
    [trimmed_script_data, scripts_line_config],
  )

  const daily_bklit = useMemo(
    () => daily_period === '24h'
      ? daily_data.map(d => ({
          label : d.ts === __daily_now_ts ? 'now' : __intraday_label(d.ts as number),
          total : d.total,
          unique: d.unique,
        }))
      : daily_data.map(d => ({ label: (d as exec_daily_point).date, total: d.total, unique: d.unique })),
    [daily_data, daily_period, __daily_now_ts],
  )

  // - per-script ACTIVE SESSION counts (real, from /accounts/details — grouped by script_id) drive - \\
  // - the ring + list. only scripts that currently hold a live session are shown; total = the       - \\
  // - authoritative project-level sum (headline).                                                    - \\
  const session_scripts = useMemo(
    () => projects
      .flatMap(p => p.scripts)
      .map((s, i) => ({ name: s.name, color: __script_palette[i % __script_palette.length], sessions: s.active_sessions ?? 0 }))
      .filter(s => s.sessions > 0)
      .sort((a, b) => b.sessions - a.sessions),
    [projects],
  )

  // - total = sum of the per-script session counts (not the project-level sum) so the headline +   - \\
  // - list add up to the same number; no off-by-one from sessions with a null script_id.           - \\
  const total_active_sessions = useMemo(
    () => session_scripts.reduce((sum, s) => sum + s.sessions, 0),
    [session_scripts],
  )

  const ring_data = useMemo<RingData[]>(() => {
    const top = session_scripts.slice(0, 5)
    const max = top[0]?.sessions || 1
    // - biggest value on the OUTERMOST ring (highest index = largest radius) so the dominant script - \\
    // - reads as a full outer arc, not a tiny inner stub. list stays desc; ring renders ascending.  - \\
    return top.map(s => ({ label: s.name, value: s.sessions, maxValue: max, color: s.color })).reverse()
  }, [session_scripts])

  const platform_bklit = useMemo(
    () => platform_pie.map((d, i) => ({ label: d.name, value: d.value, color: __pie_platform_colors[i % __pie_platform_colors.length] })),
    [platform_pie],
  )
  const executor_bklit = useMemo(
    () => executor_pie.map((d, i) => ({ label: d.name, value: d.value, color: __pie_exec_colors[i % __pie_exec_colors.length] })),
    [executor_pie],
  )

  // - today's hourly sparkline series for the stat cards (bklit area, x = Date). memoized so the - \\
  // - four mini charts keep a stable data ref and don't replay on every poll / re-render.        - \\
  const spark_exec  = useMemo(() => hourly_exec_chart.map(d => ({ date: new Date(d.t_unix * 1000), v: d.desktop + d.mobile })), [hourly_exec_chart])
  const spark_users = useMemo(() => hourly_daily_chart.map(d => ({ date: new Date((d.ts ?? 0) * 1000), v: d.unique })),         [hourly_daily_chart])
  const spark_ban   = useMemo(() => hourly_exec_chart.map(d => ({ date: new Date(d.t_unix * 1000), v: 0 })),                    [hourly_exec_chart])

  const exec_peak = exec_data.length
    ? Math.max(...exec_data.map(d => d.desktop + d.mobile))
    : 0

  return (
    // - StaticChartPreviewProvider: render the bklit time-series charts at their resting "ready" - \\
    // - state (no enter-reveal). motion can't animate the SVG <clipPath> grow-rect reliably here, - \\
    // - which left the area/line marks clipped to nothing; static keeps them visible + interactive. - \\
    <StaticChartPreviewProvider>
    <div className="space-y-5">

      {/* - system announcements: expiry warnings, maintenance, etc. one banner per item, colored by level - */}
      {announcements.length > 0 && (
        <div className="space-y-2">
          {announcements.map(a => {
            const __style =
              a.level === 'danger'  ? 'border-red-500/30 bg-red-500/10 text-red-200'
            : a.level === 'warning' ? 'border-amber-500/30 bg-amber-500/10 text-amber-200'
                                    : 'border-blue-500/30 bg-blue-500/10 text-blue-200'
            const __Icon =
              a.level === 'danger'  ? DangerCircle
            : a.level === 'warning' ? DangerTriangle
                                    : InfoCircle
            return (
              <div
                key      ={a.id}
                className={cn('flex items-start gap-3 rounded-lg border px-3.5 py-3', __style)}
              >
                <__Icon size={18} color="currentColor" />
                <div className="flex-1 min-w-0">
                  <div className="text-[13px] font-medium leading-tight">{a.title}</div>
                  <div className="text-[12px] opacity-80 mt-0.5">{a.message}</div>
                </div>
              </div>
            )
          })}
        </div>
      )}

      {/* - header - */}
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <GraphNewUp size={18} color="currentColor" className="text-foreground/50" />
          <span className="text-base font-medium text-foreground/80" style={{ letterSpacing: '-0.3px' }}>
            Analytics
          </span>
        </div>
        {header_action}
      </div>

      {/* - stat cards: today's hourly sparkline + day-over-day trend - */}
      <div className={__cards_grid}>
        {(() => {

          // - today vs yesterday totals — drives the trend badge - \\
          const __exec_today    = spark_exec.reduce((s, d) => s + d.v, 0)
          const __exec_yest     = exec_chart.length >= 2
            ? (exec_chart[exec_chart.length - 2].desktop + exec_chart[exec_chart.length - 2].mobile)
            : 0
          const __users_total   = stats?.t_user                     ?? 0
          const __users_yest    = stats?.t_user_yesterday           ?? 0
          const __banned_total  = stats?.t_cracker_banned           ?? 0
          const __banned_yest   = stats?.t_cracker_banned_yesterday ?? 0

          const __day_trend = (today: number, yesterday: number) => {
            if (today === yesterday)  return null
            if (yesterday === 0)      return today > 0 ? 100 : null
            return ((today - yesterday) / yesterday) * 100
          }

          const __cards = [
            { label: 'Total Executions', value: (stats?.t_exc            ?? 0).toLocaleString(), spark: spark_exec,  color: '#3b82f6', trend: __day_trend(__exec_today,    __exec_yest),   accent: true,  sk_w: 'w-24', sk_lbl: 'w-28' },
            { label: 'Total Users',      value: String(__users_total),                             spark: spark_users, color: '#10b981', trend: __day_trend(__users_total,  __users_yest),  accent: false, sk_w: 'w-14', sk_lbl: 'w-20' },
            { label: 'Executions Today', value: String(stats?.t_execution_today ?? 0),           spark: spark_exec,  color: '#f59e0b', trend: __day_trend(__exec_today,    __exec_yest),   accent: false, sk_w: 'w-14', sk_lbl: 'w-28' },
            { label: 'Crackers Banned',  value: String(__banned_total),                            spark: spark_ban,   color: '#ef4444', trend: __day_trend(__banned_total, __banned_yest), accent: false, sk_w: 'w-14', sk_lbl: 'w-28' },
          ]

          return __cards.map((card) => (
            <Card key={card.label} className={cn('relative overflow-hidden', card.accent && 'border-blue-500/20')}>
              <Card.Content className="p-0">
                {loading ? (
                  <div className="flex flex-col gap-2 px-3 pt-3 pb-3">
                    <Skeleton className={cn('h-4 rounded', card.sk_lbl)} />
                    <div className="flex items-center justify-between gap-2">
                      <Skeleton className={cn('h-8 rounded-md', card.sk_w)} />
                      <Skeleton className="h-5 w-12 rounded-md shrink-0" />
                    </div>
                    <Skeleton className="h-5 w-full rounded-md mt-1" />
                  </div>
                ) : (
                  <>
                    <div className="flex flex-col gap-1.5 px-3 pt-3 pb-2">
                      <span className="text-sm text-foreground/40">{card.label}</span>
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[2rem] font-medium tracking-tight leading-none text-foreground">
                          {card.value}
                        </span>
                        {card.trend !== null && (
                          <span className={cn(
                            'inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md text-[11px] font-medium shrink-0',
                            card.trend >= 0 ? 'bg-emerald-500/10 text-emerald-400' : 'bg-red-500/10 text-red-400',
                          )}>
                            {card.trend >= 0
                              ? <AltArrowUp   size={11} color="currentColor" weight="Bold" />
                              : <AltArrowDown size={11} color="currentColor" weight="Bold" />
                            }
                            {Math.abs(card.trend).toFixed(1)}%
                          </span>
                        )}
                      </div>
                    </div>
                    <div className="h-6 w-full opacity-70">
                      <AreaChart
                        data       ={card.spark}
                        xDataKey   ="date"
                        margin     ={{ top: 2, right: 0, bottom: 2, left: 0 }}
                        className  ="h-6"
                        style      ={{ aspectRatio: 'auto' }}
                      >
                        <Area
                          dataKey      ="v"
                          fill         ={card.color}
                          stroke       ={card.color}
                          strokeWidth  ={1.75}
                          fadeEdges
                          showHighlight={false}
                        />
                      </AreaChart>
                    </div>
                  </>
                )}
              </Card.Content>
            </Card>
          ))
        })()}
      </div>

      {/* - execution line chart - */}
      <Card>
        <Card.Header>
          <div className="flex items-start justify-between w-full gap-3">
            <div>
              <Card.Title style={{ letterSpacing: '-0.3px' }}>Execution</Card.Title>
              {loading
                ? <div className="mt-0.5"><Skeleton className="h-4 w-56 rounded-md" /></div>
                : <Card.Description className="mt-0.5">Peak {exec_peak} execs in {period === '24h' ? 'one hour' : 'one day'}</Card.Description>
              }
            </div>

            {/* - period + chart type tabs stacked right - */}
            <div className="flex flex-col items-end gap-2 shrink-0">
              <Tabs
                selectedKey      ={period}
                onSelectionChange={(k) => set_period(k as typeof period)}
              >
                <Tabs.ListContainer>
                  <Tabs.List
                    aria-label="Period"
                    className="w-fit *:h-6 *:w-fit *:px-3 *:text-sm *:font-normal *:data-[selected=true]:text-accent-foreground"
                  >
                    <Tabs.Tab id="24h">24h<Tabs.Indicator className="bg-accent" /></Tabs.Tab>
                    <Tabs.Tab id="7d">7d<Tabs.Indicator className="bg-accent" /></Tabs.Tab>
                    <Tabs.Tab id="30d">30d<Tabs.Indicator className="bg-accent" /></Tabs.Tab>
                  </Tabs.List>
                </Tabs.ListContainer>
              </Tabs>
              <Tabs
                selectedKey      ={chart_inner}
                onSelectionChange={(k) => set_chart_inner(k as typeof chart_inner)}
              >
                <Tabs.ListContainer>
                  <Tabs.List
                    aria-label="Chart type"
                    className="w-fit *:h-6 *:w-fit *:px-3 *:text-sm *:font-normal *:data-[selected=true]:text-accent-foreground"
                  >
                    <Tabs.Tab id="chart">Execution<Tabs.Indicator className="bg-accent" /></Tabs.Tab>
                    <Tabs.Tab id="scripts">Script Execution<Tabs.Indicator className="bg-accent" /></Tabs.Tab>
                  </Tabs.List>
                </Tabs.ListContainer>
              </Tabs>
            </div>

          </div>
        </Card.Header>

        {/* - chart panels - */}
        {chart_inner === 'chart' ? (
          <div>
            {loading ? (
              <div className="px-2 pt-1">
                <AreaChartLoading
                  className  ="h-[250px]"
                  aspectRatio="auto"
                  margin     ={{ top: 12, right: 14, bottom: 30, left: 14 }}
                />
              </div>
            ) : (
              <div className="px-2 pt-1">
                <AreaChart
                  data      ={exec_bklit}
                  xDataKey  ="date"
                  margin    ={{ top: 12, right: 14, bottom: 30, left: 14 }}
                  className ="h-[250px]"
                  style     ={{ aspectRatio: 'auto' }}
                >
                  <Grid horizontal vertical={false} />
                  <XAxis numTicks={5} tickFormat={period === '24h' ? __hour_tick : undefined} />
                  <Area dataKey="mobile"  fill="#06b6d4" stroke="#06b6d4" strokeWidth={2} />
                  <Area dataKey="desktop" fill="#3b82f6" stroke="#3b82f6" strokeWidth={2} />
                  <ChartTooltip
                    showDots
                    content={({ point }) => <ExecTooltipBody point={point} exec_top={exec_top} />}
                  />
                </AreaChart>
              </div>
            )}
            <div className="px-5 pb-4 pt-1 flex items-center gap-4">
              {Object.values(__exec_series).map(cfg => (
                <div key={cfg.label} className="flex items-center gap-1.5">
                  <span className="w-2 h-2 rounded-full shrink-0" style={{ background: cfg.color }} />
                  <span className="text-xs text-foreground/35">{cfg.label}</span>
                </div>
              ))}
            </div>
          </div>
        ) : (
          <div>
            {loading ? (
              <div className="px-2 pt-1">
                <AreaChartLoading
                  className  ="h-[250px]"
                  aspectRatio="auto"
                  margin     ={{ top: 12, right: 14, bottom: 30, left: 14 }}
                />
              </div>
            ) : (
              <div className="px-2 pt-1">
                <AreaChart
                  data      ={script_bklit}
                  xDataKey  ="date"
                  margin    ={{ top: 12, right: 14, bottom: 30, left: 14 }}
                  className ="h-[250px]"
                  style     ={{ aspectRatio: 'auto' }}
                >
                  <Grid horizontal vertical={false} />
                  <XAxis numTicks={5} tickFormat={period === '24h' ? __hour_tick : undefined} />
                  {Object.entries(scripts_line_config).map(([key, cfg]) => (
                    <Area key={key} dataKey={key} fill={cfg.color} stroke={cfg.color} strokeWidth={2} />
                  ))}
                  <ChartTooltip
                    showDots
                    rows={(p) => Object.entries(scripts_line_config).map(([key, cfg]) => ({
                      color: cfg.color,
                      label: cfg.label,
                      value: Number(p[key] ?? 0),
                    }))}
                  />
                </AreaChart>
              </div>
            )}
            <div className="px-5 pb-4 pt-1 flex flex-wrap items-center gap-4">
              {Object.values(scripts_line_config).map(cfg => (
                <div key={cfg.label} className="flex items-center gap-1.5">
                  <span className="w-2 h-2 rounded-full shrink-0" style={{ background: cfg.color }} />
                  <span className="text-xs text-foreground/35">{cfg.label}</span>
                </div>
              ))}
            </div>
          </div>
        )}
      </Card>

      {/* - row 1: daily activity bar chart + platform pie - */}
      <div className={__row_grid}>

        {/* - daily bar chart (2/3 width) - */}
        <Card className={__col_span2}>
          <Card.Header>
            <div className="flex items-center justify-between w-full gap-3">
              <div>
                <Card.Title style={{ letterSpacing: '-0.3px' }}>Daily Activity</Card.Title>
                <Card.Description className="mt-0.5">Total executions vs FFA executions</Card.Description>
              </div>
              <div className="shrink-0">
                <Tabs selectedKey={daily_period} onSelectionChange={k => set_daily_period(k as typeof daily_period)}>
                  <Tabs.ListContainer>
                    <Tabs.List
                      aria-label="Daily period"
                      className="w-fit *:h-6 *:w-fit *:px-3 *:text-sm *:font-normal *:data-[selected=true]:text-accent-foreground"
                    >
                      <Tabs.Tab id="24h">24h<Tabs.Indicator className="bg-accent" /></Tabs.Tab>
                      <Tabs.Tab id="7d">7d<Tabs.Indicator className="bg-accent" /></Tabs.Tab>
                    </Tabs.List>
                  </Tabs.ListContainer>
                </Tabs>
              </div>
            </div>
          </Card.Header>
          <Card.Content>
            {loading ? (
              <BarChartLoading
                orientation ="vertical"
                className   ="h-[220px]"
                aspectRatio ="auto"
                margin      ={{ top: 16, right: 8, bottom: 28, left: 8 }}
              />
            ) : (
              <BarChart
                data        ={daily_bklit}
                xDataKey    ="label"
                barGap      ={daily_period === '24h' ? 0.25 : 0.4}
                margin      ={{ top: 16, right: 8, bottom: 28, left: 8 }}
                aspectRatio ="auto"
                className   ="h-[220px]"
              >
                <Grid horizontal vertical={false} />
                <Bar dataKey="total"  fill="#3b82f6" />
                <Bar dataKey="unique" fill="#06b6d4" />
                <BarXAxis />
                <ChartTooltip
                  showCrosshair={false}
                  showDots     ={false}
                  showDatePill ={false}
                  rows={(p) => [
                    { color: '#3b82f6', label: 'Total Execs',   value: Number(p.total) },
                    { color: '#06b6d4', label: 'FFA Execution', value: Number(p.unique) },
                  ]}
                />
              </BarChart>
            )}
            {/* - legend - */}
            <div className="flex items-center gap-5 mt-3 px-1 text-xs text-foreground/50">
              <span className="flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-[2px] bg-blue-500" />
                Total Execs
                <span className="text-foreground font-medium ml-1">{daily_total.toLocaleString()}</span>
              </span>
              <span className="flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-[2px] bg-cyan-500" />
                FFA Execution
                <span className="text-foreground font-medium ml-1">{daily_unique.toLocaleString()}</span>
              </span>
            </div>
          </Card.Content>
        </Card>

        {/* - platform split pie (1/3 width) - */}
        <Card>
          <Card.Header>
            <Card.Title style={{ letterSpacing: '-0.3px' }}>Platform Split</Card.Title>
            <Card.Description className="mt-0.5">Desktop vs Mobile</Card.Description>
          </Card.Header>
          <Card.Content>
            {loading ? (
              <>
                <div className="flex justify-center py-1">
                  <PieChartLoading size={180} innerRadius={54} />
                </div>
                <div className="flex flex-col gap-2 mt-4">
                  {[1, 2].map(i => (
                    <div key={i} className="flex items-center gap-2">
                      <Skeleton className="w-2 h-2 rounded-[2px] shrink-0" />
                      <Skeleton className="h-3 flex-1 rounded" />
                      <Skeleton className="h-3 w-10 rounded" />
                    </div>
                  ))}
                </div>
              </>
            ) : platform_bklit.length === 0 ? (
              <ChartEmptyState
                icon     ={Devices}
                title    ="No platform split yet"
                hint     ="Desktop and mobile shares appear as soon as the first execution is recorded."
                className="min-h-[180px]"
              />
            ) : (
              <>
                <div className="flex justify-center py-1">
                  <PieChart
                    data        ={platform_bklit}
                    size        ={180}
                    geometryScrubbing
                    innerRadius ={54}
                    cornerRadius={2}
                    padAngle    ={0.02}
                  >
                    <PieCenter defaultLabel="Total" />
                    <PieTooltip valueLabel="Executions" />
                  </PieChart>
                </div>
                <PieLegend items={platform_bklit} />
              </>
            )}
          </Card.Content>
        </Card>

      </div>

      {/* - active sessions — TEMPORARILY HIDDEN. flip the `false &&` below to true to restore. - */}
      {false && (
      <Card>
        <Card.Header>
          <Card.Title style={{ letterSpacing: '-0.3px' }}>Active Sessions</Card.Title>
          <Card.Description className="mt-0.5">Live sessions per script</Card.Description>
        </Card.Header>
        <Card.Content>
          {loading ? (
            <div className="flex flex-col items-center gap-6 sm:flex-row sm:gap-8">
              <div className="flex shrink-0 flex-col items-center gap-3">
                <Skeleton className="h-8 w-40 rounded-md" />
                <RingChartLoading
                  size            ={180}
                  strokeWidth     ={13}
                  ringGap         ={7}
                  baseInnerRadius ={28}
                  ringCount       ={5}
                />
              </div>
              <div className="w-full min-w-0 flex-1">
                <Skeleton className="mb-2 h-3 w-44 rounded" />
                <div className="flex flex-col gap-0.5">
                  {[1, 2, 3, 4].map(i => (
                    <div key={i} className="flex items-center gap-2.5 px-2 py-2">
                      <Skeleton className="h-2 w-2 rounded-full shrink-0" />
                      <Skeleton className="h-3.5 flex-1 rounded" />
                      <Skeleton className="h-3.5 w-8 rounded" />
                    </div>
                  ))}
                </div>
              </div>
            </div>
          ) : (
            <div className="flex flex-col items-center gap-6 sm:flex-row sm:gap-8">

              {/* - ring + live headline - */}
              <div className="flex shrink-0 flex-col items-center gap-3">
                <div className="flex items-baseline gap-2">
                  <span className="relative flex h-2 w-2 self-center">
                    <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-60" />
                    <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-500" />
                  </span>
                  <span className="text-[2rem] font-medium leading-none tracking-tight text-foreground tabular-nums">
                    {total_active_sessions.toLocaleString()}
                  </span>
                  <span className="text-sm text-foreground/40">active now</span>
                </div>
                {ring_data.length > 0 ? (
                  <RingChart
                    data            ={ring_data}
                    size            ={180}
                    strokeWidth     ={13}
                    ringGap         ={7}
                    baseInnerRadius ={28}
                    geometryScrubbing
                  >
                    {null}
                  </RingChart>
                ) : (
                  <div className="flex h-[180px] w-[180px] items-center justify-center text-xs text-foreground/25">
                    no active sessions
                  </div>
                )}
              </div>

              {/* - per-script list - */}
              <div className="w-full min-w-0 flex-1">
                <div className="mb-2 px-1 text-xs text-foreground/40">Scripts with live sessions</div>
                {session_scripts.length === 0 ? (
                  <div className="px-2 py-6 text-xs text-foreground/25">no scripts with live sessions</div>
                ) : (
                  <div className="flex flex-col gap-0.5">
                    {session_scripts.slice(0, 5).map(s => (
                      <div key={s.name} className="flex items-center gap-2.5 rounded-lg px-2 py-2 hover:bg-foreground/[0.03]">
                        <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: s.color }} />
                        <span className="flex-1 truncate text-sm text-foreground/70">{s.name}</span>
                        <span className="text-sm font-medium text-foreground tabular-nums">{s.sessions.toLocaleString()}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

            </div>
          )}
        </Card.Content>
      </Card>
      )}

      {/* - row 2: top region choropleth + executor breakdown pie - */}
      <div className={__row_grid}>

        {/* - top region (2/3 width) - */}
        <Card className={__col_span2}>
          <Card.Header>
            <Card.Title style={{ letterSpacing: '-0.3px' }}>Top Region</Card.Title>
            <Card.Description className="mt-0.5">Executions by country / region</Card.Description>
          </Card.Header>
          <Card.Content>
            {loading ? (
              <ChoroplethChartLoading
                data       ={choropleth_fc}
                center     ={[12, 28]}
                className  ="h-[280px]"
                aspectRatio="auto"
              />
            ) : top_region.length === 0 ? (
              <ChartEmptyState
                icon     ={Global}
                title    ="No regions yet"
                hint     ="Countries light up here once your loader runs — each execution is mapped from its request origin."
                className="min-h-[280px]"
              />
            ) : (
              <ChoroplethChart
                data             ={choropleth_fc}
                animationDuration={0}
                aspectRatio      ="auto"
                center           ={[12, 28]}
                className        ="h-[280px]"
                zoomEnabled
                zoomMin          ={1}
                zoomMax          ={8}
              >
                <ChoroplethFeatureComponent
                  getFeatureColor={region_color}
                  stroke         ="var(--background)"
                  strokeWidth    ={0.4}
                />
                <ChoroplethTooltip
                  getFeatureName ={region_label}
                  getFeatureValue={(f) => Number((f.properties as { value?: number })?.value ?? 0)}
                  valueLabel     ="Executions"
                />
                <ChoroplethZoomControls />
              </ChoroplethChart>
            )}
          </Card.Content>
        </Card>

        {/* - executor breakdown pie (1/3 width) - */}
        <Card>
          <Card.Header>
            <Card.Title style={{ letterSpacing: '-0.3px' }}>Executor Breakdown</Card.Title>
            <Card.Description className="mt-0.5">Executions by executor app</Card.Description>
          </Card.Header>
          <Card.Content>
            {loading ? (
              <>
                <div className="flex justify-center py-1">
                  <PieChartLoading size={160} innerRadius={46} />
                </div>
                <div className="flex flex-col gap-2 mt-4">
                  {[1, 2, 3, 4].map(i => (
                    <div key={i} className="flex items-center gap-2">
                      <Skeleton className="w-2 h-2 rounded-[2px] shrink-0" />
                      <Skeleton className="h-3 flex-1 rounded" />
                      <Skeleton className="h-3 w-10 rounded" />
                    </div>
                  ))}
                </div>
              </>
            ) : executor_bklit.length === 0 ? (
              <ChartEmptyState
                icon     ={Cpu}
                title    ="No executors yet"
                hint     ="Every executor app that loads your script shows up here."
                className="min-h-[160px]"
              />
            ) : (
              <>
                <div className="flex justify-center py-1">
                  <PieChart
                    data        ={executor_bklit}
                    size        ={160}
                    geometryScrubbing
                    innerRadius ={46}
                    cornerRadius={2}
                    padAngle    ={0.02}
                  >
                    <PieCenter defaultLabel="Total" />
                    <PieTooltip valueLabel="Executions" />
                  </PieChart>
                </div>
                <PieLegend items={executor_bklit} />
              </>
            )}
          </Card.Content>
        </Card>

      </div>

      {/* - games stats - */}
      <Card>
        <Card.Header>
          <Card.Title style={{ letterSpacing: '-0.3px' }}>Games</Card.Title>
          <Card.Description className="mt-0.5">Top Roblox games by execution count</Card.Description>
        </Card.Header>
        <Card.Content className="p-0">
          <div className="px-2 pb-3">
            {loading
              ? Array.from({ length: 4 }).map((_, i) => (
                  <div key={i} className="px-3 py-3">
                    <div className="flex items-center gap-3 mb-2">
                      <Skeleton className="w-9 h-9 rounded-lg shrink-0" />
                      <Skeleton className="h-4 flex-1 rounded-md" />
                      <Skeleton className="h-4 w-14 rounded-md" />
                    </div>
                    <Skeleton className="h-1 w-full rounded-full" />
                  </div>
                ))
              : top_games.length === 0
              ? <ChartEmptyState
                  icon     ={Gamepad}
                  title    ="No games yet"
                  hint     ="Every Roblox game your script runs in gets ranked here by execution count."
                  className="py-10"
                />
              : (() => {
                  const total_games = top_games.reduce((s: number, g: top_game_entry) => s + g.count, 0)
                  const max_count   = top_games[0]?.count ?? 1
                  return top_games.map((game: top_game_entry, idx: number) => {
                    const pct = total_games > 0 ? (game.count / total_games) * 100 : 0
                    const bar = max_count  > 0 ? (game.count / max_count)   * 100 : 0
                    return (
                      <div
                        key  ={game.name}
                        className={cn(
                          'flex items-center gap-3 px-3 py-3 rounded-xl',
                          idx % 2 === 0 ? 'bg-foreground/[0.02]' : '',
                        )}
                      >
                        {/* - icon with matching color dropshadow — src from roblox api - */}
                        <div className="relative w-9 h-9 shrink-0">
                          {game_icons[game.pid] && (
                            <Image
                              src   ={game_icons[game.pid]}
                              alt   =""
                              width ={36}
                              height={36}
                              aria-hidden
                              className="absolute inset-0 w-full h-full rounded-lg object-cover blur-[6px] opacity-60 scale-110"
                            />
                          )}
                          <div className="relative w-9 h-9 rounded-lg overflow-hidden bg-foreground/[0.06]">
                            {game_icons[game.pid] ? (
                              <Image
                                src   ={game_icons[game.pid]}
                                alt   ={game.name}
                                width ={36}
                                height={36}
                                className="object-cover w-full h-full"
                              />
                            ) : (
                              <div className="w-full h-full animate-pulse bg-foreground/[0.08] rounded-lg" />
                            )}
                          </div>
                        </div>
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center justify-between gap-2 mb-1">
                            <span className="text-sm text-foreground/70 truncate">{game.name}</span>
                            <div className="flex items-center gap-1.5 shrink-0">
                              <span className="text-[10px] text-foreground/40">
                                {pct > 0 ? `${pct.toFixed(1)}%` : '—'}
                              </span>
                              <span className="text-xs text-foreground/30 font-normal">
                                {game.count.toLocaleString()}
                              </span>
                            </div>
                          </div>
                          <ProgressBar
                            aria-label={`${game.name} execution share`}
                            value     ={bar}
                            minValue  ={0}
                            maxValue  ={100}
                            className ="w-full [&_[data-slot=track]]:h-1 [&_[data-slot=track]]:rounded-full [&_[data-slot=track]]:bg-foreground/[0.05] [&_[data-slot=fill]]:bg-emerald-500/70 [&_[data-slot=fill]]:rounded-full"
                          >
                            <ProgressBar.Track>
                              <ProgressBar.Fill />
                            </ProgressBar.Track>
                          </ProgressBar>
                        </div>
                      </div>
                    )
                  })
                })()
            }
          </div>
        </Card.Content>
      </Card>

      {/* - server status load — HIDDEN. flip the `false &&` below to true to restore. - */}
      {false && (
      <Card>
        <Card.Header>
          <Card.Title style={{ letterSpacing: '-0.3px' }}>Server Status</Card.Title>
          <Card.Description className="mt-0.5">Real-time load per region</Card.Description>
        </Card.Header>
        <Card.Content className="p-0 pb-2">
          <Table className="[&_th]:text-[11px] [&_td]:py-3">
            <Table.ScrollContainer>
              <Table.Content aria-label="Regions">

                <Table.Header>
                  <Table.Column id="region"  isRowHeader>Region</Table.Column>
                  <Table.Column id="load"              >Load</Table.Column>
                  <Table.Column id="req_s"             >Req/s</Table.Column>
                  <Table.Column id="active"            >Active</Table.Column>
                  <Table.Column id="status"            >Status</Table.Column>
                </Table.Header>

                <Table.Body>
                  {loading ? (
                    Array.from({ length: 4 }).map((_, i) => (
                      <Table.Row key={i} id={String(i)}>
                        <Table.Cell>
                          <div className="space-y-1.5">
                            <Skeleton className="h-3.5 w-36 rounded" />
                            <Skeleton className="h-1.5 w-40 rounded-full" />
                          </div>
                        </Table.Cell>
                        <Table.Cell><Skeleton className="h-3 w-10 rounded" /></Table.Cell>
                        <Table.Cell><Skeleton className="h-3 w-12 rounded" /></Table.Cell>
                        <Table.Cell><Skeleton className="h-3 w-14 rounded" /></Table.Cell>
                        <Table.Cell><Skeleton className="h-5 w-16 rounded-full" /></Table.Cell>
                      </Table.Row>
                    ))
                  ) : (
                    server_status.map((srv: server_status_entry) => {

                      const load_color =
                        srv.load_pct >= 85 ? 'bg-red-500/70'
                        : srv.load_pct >= 60 ? 'bg-amber-500/70'
                        :                        'bg-emerald-500/70'

                      const load_text =
                        srv.load_pct >= 85 ? 'text-red-400'
                        : srv.load_pct >= 60 ? 'text-amber-400'
                        :                        'text-foreground/65'

                      const status_cfg = {
                        online  : { label: 'Online',   dot: 'bg-emerald-500', text: 'text-emerald-400' },
                        degraded: { label: 'Degraded', dot: 'bg-amber-500',   text: 'text-amber-400'   },
                        offline : { label: 'Offline',  dot: 'bg-red-500',     text: 'text-red-400'     },
                      } as const

                      const { label, dot, text } = status_cfg[srv.status]

                      return (
                        <Table.Row key={srv.region} id={srv.region}>

                          {/* - region + progress bar - */}
                          <Table.Cell>
                            <div className="min-w-[160px]">
                              <span className="text-[13px] text-foreground/70 font-medium">{srv.region}</span>
                              <div className="mt-1.5 h-1 w-full rounded-full bg-foreground/[0.06] overflow-hidden">
                                <div
                                  className={cn('h-full rounded-full transition-all duration-500', load_color)}
                                  style={{ width: `${Math.min(srv.load_pct, 100)}%` }}
                                />
                              </div>
                            </div>
                          </Table.Cell>

                          {/* - load % - */}
                          <Table.Cell>
                            <span className={cn('text-[13px] font-medium', load_text)}>
                              {srv.load_pct}%
                            </span>
                          </Table.Cell>

                          {/* - req/s - */}
                          <Table.Cell>
                            <span className="text-[13px] text-foreground/55">
                              {srv.req_s.toLocaleString()}
                            </span>
                          </Table.Cell>

                          {/* - active - */}
                          <Table.Cell>
                            <span className="text-[13px] text-foreground/55">
                              {srv.active.toLocaleString()}
                            </span>
                          </Table.Cell>

                          {/* - status badge - */}
                          <Table.Cell>
                            <div className="flex items-center gap-1.5">
                              <span className={cn('w-1.5 h-1.5 rounded-full shrink-0', dot)} />
                              <span className={cn('text-[12px] font-medium', text)}>{label}</span>
                            </div>
                          </Table.Cell>

                        </Table.Row>
                      )
                    })
                  )}
                </Table.Body>

              </Table.Content>
            </Table.ScrollContainer>
          </Table>
        </Card.Content>
      </Card>
      )}

    </div>
    </StaticChartPreviewProvider>
  )
}
