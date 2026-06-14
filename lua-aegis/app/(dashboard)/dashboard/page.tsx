'use client'

// - overview dashboard — execution charts, platform breakdown, region, executor stats - \\
import { useState, useEffect, useMemo } from 'react'
import Image                            from 'next/image'
import { AreaChart, Area,
         BarChart, Bar, Cell, LabelList,
         PieChart, Pie,
         CartesianGrid,
         XAxis, YAxis,
         ReferenceLine,
         Tooltip as RechartsTooltip,
         ResponsiveContainer }          from 'recharts'
import { ChartContainer,
         type ChartConfig }             from '@/components/ui/chart'
import { cn }                           from '@/lib/utils'
import { GraphNewUp,
         AltArrowUp,
         AltArrowDown,
         InfoCircle,
         DangerCircle,
         DangerTriangle }               from '@solar-icons/react'
import { Card }                         from '@hui-component/card'
import { Tabs }                         from '@hui-component/tabs'
import { Skeleton }                     from '@hui-component/skeleton'
import { ProgressBar }                  from '@hui-component/progress'
import { Table }                         from '@hui-component/table'
import { useSession }                   from '@/components/layout/layout_components'
import type { analytics_overview_response,
              top_executor_entry,
              top_game_entry,
              server_status_entry,
              account_project,
              account_details_response,
              announcement_item,
              announcement_response }    from '@/models'

// !!! TYPES !!! \\

interface tooltip_payload_item {
  dataKey: string
  value  : number
  color  : string
  payload: Record<string, number>
}

// !!! CHART CONFIGS !!! \\

const __exec_line_config = {
  desktop: { label: 'Desktop', color: '#3b82f6' },
  mobile : { label: 'Mobile',  color: '#06b6d4' },
} satisfies ChartConfig

const __bar_daily_config: ChartConfig = {
  total : { label: 'Total Execs',   color: '#3b82f6' },
  unique: { label: 'FFA Execution', color: '#06b6d4' },
}

const __region_config: ChartConfig = {
  count: { label: 'Executions', color: '#3b82f6' },
}

// - script line palette — cycles through for n scripts - \\
const __script_palette = [
  '#3b82f6', '#06b6d4', '#f59e0b', '#8b5cf6', '#f43f5e',
  '#3b82f6', '#a78bfa', '#34d399', '#fb923c', '#e879f9',
]

const __pie_platform_colors = ['#3b82f6', '#06b6d4']
const __pie_exec_colors     = ['#3b82f6', '#06b6d4', '#f59e0b', '#8b5cf6', '#6b7280']

// !!! TOOLTIP COMPONENTS !!! \\

/**
 * @description exec line chart tooltip — shows top executors for that hour
 * @param active   - recharts active state
 * @param payload  - recharts payload items
 * @param label    - x-axis label (unix timestamp)
 * @param exec_top - top executors per hour from API response
 * @returns {JSX.Element | null}
 */
function ExecTooltipContent({
  active,
  payload,
  label,
  exec_top,
  is_intraday,
}: {
  active      ?: boolean
  payload     ?: tooltip_payload_item[]
  label       ?: string | number
  exec_top    ?: Record<string, top_executor_entry[]>
  is_intraday ?: boolean
}) {
  if (!active || !payload?.length) return null
  const top   = (exec_top ?? {})[String(label ?? '')] ?? []
  const total = payload.reduce((s, p) => s + (p.value ?? 0), 0)
  const date  = new Date(Number(label) * 1000)
  const date_str = isNaN(date.getTime())
    ? ''
    : is_intraday
      ? date.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
      : date.toLocaleDateString('en-GB', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' })
  return (
    <div className="rounded-xl border border-foreground/[0.08] bg-surface-secondary px-3 py-2.5 shadow-xl text-xs min-w-[160px]">
      {date_str && (
        <div className="text-foreground/40 mb-2 pb-1.5 border-b border-foreground/[0.06]">{date_str}</div>
      )}
      {top.length > 0 && (
        <div className="flex flex-col gap-1 pb-2 mb-2 border-b border-foreground/[0.06]">
          {top.map(e => (
            <div key={e.executor} className="flex items-center justify-between gap-4">
              <span className="text-foreground/60">{e.executor}</span>
              <span className="font-medium text-foreground">
                {e.total}<span className="font-normal text-foreground/40">x</span>
              </span>
            </div>
          ))}
        </div>
      )}
      <div className="flex flex-col gap-1">
        {payload.map((p, i) => (
          <div key={i} className="flex items-center gap-2">
            <span className="w-2 h-2 rounded-[2px] shrink-0" style={{ background: p.color }} />
            <span className="text-foreground/60">
              {__exec_line_config[p.dataKey as keyof typeof __exec_line_config]?.label ?? p.dataKey}
            </span>
            <span className="ml-auto font-medium text-foreground">
              {p.value}<span className="font-normal text-foreground/40 ml-0.5">execs</span>
            </span>
          </div>
        ))}
      </div>
      <div className="flex items-center border-t border-foreground/[0.06] pt-1.5 mt-1.5 text-foreground/50">
        Total
        <span className="ml-auto font-medium text-foreground">
          {total}<span className="font-normal text-foreground/40 ml-0.5">execs</span>
        </span>
      </div>
    </div>
  )
}

/**
 * @description scripts line chart tooltip — per-script execution count
 * @param active         - recharts active state
 * @param payload        - recharts payload items
 * @param scripts_config - dynamic config derived from project scripts
 * @returns {JSX.Element | null}
 */
function ScriptsTooltipContent({
  active,
  payload,
  label,
  scripts_config,
  is_intraday,
}: {
  active         ?: boolean
  payload        ?: tooltip_payload_item[]
  label          ?: string | number
  scripts_config  : ChartConfig
  is_intraday    ?: boolean
}) {
  if (!active || !payload?.length) return null
  const total    = payload.reduce((s, p) => s + (p.value ?? 0), 0)
  const date     = new Date(Number(label) * 1000)
  const date_str = isNaN(date.getTime())
    ? ''
    : is_intraday
    ? date.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
    : date.toLocaleDateString('en-GB', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' })
  return (
    <div className="rounded-xl border border-foreground/[0.08] bg-surface-secondary px-3 py-2.5 shadow-xl text-xs min-w-[160px]">
      {date_str && (
        <div className="text-foreground/40 mb-2 pb-1.5 border-b border-foreground/[0.06]">{date_str}</div>
      )}
      <div className="flex flex-col gap-1">
        {payload.map((p, i) => (
          <div key={i} className="flex items-center gap-2">
            <span className="w-2 h-2 rounded-[2px] shrink-0" style={{ background: p.color }} />
            <span className="text-foreground/60">
              {scripts_config[p.dataKey as keyof typeof scripts_config]?.label ?? p.dataKey}
            </span>
            <span className="ml-auto font-medium text-foreground">
              {p.value}<span className="font-normal text-foreground/40 ml-0.5">execs</span>
            </span>
          </div>
        ))}
      </div>
      <div className="flex items-center border-t border-foreground/[0.06] pt-1.5 mt-1.5 text-foreground/50">
        Total
        <span className="ml-auto font-medium text-foreground">
          {total}<span className="font-normal text-foreground/40 ml-0.5">execs</span>
        </span>
      </div>
    </div>
  )
}

/**
 * @description generic bar chart tooltip
 * @param active   - recharts active flag
 * @param payload  - recharts payload
 * @param label    - x-axis label
 * @returns {JSX.Element | null}
 */
function BarTooltip({
  active,
  payload,
  label,
  is_intraday,
}: {
  active      ?: boolean
  payload     ?: { dataKey: string; value: number; color: string }[]
  label       ?: string | number
  is_intraday ?: boolean
}) {
  if (!active || !payload?.length) return null
  const label_str = is_intraday && typeof label === 'number'
    ? new Date(label * 1000).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
    : String(label ?? '')
  return (
    <div className="rounded-xl border border-foreground/[0.08] bg-surface-secondary px-3 py-2.5 shadow-xl text-xs min-w-[140px]">
      <p className="text-foreground/50 mb-1.5">{label_str}</p>
      {payload.map((p, i) => (
        <div key={i} className="flex items-center gap-2">
          <span className="w-2 h-2 rounded-[2px] shrink-0" style={{ background: p.color }} />
          <span className="text-foreground/60">
            {__bar_daily_config[p.dataKey as keyof typeof __bar_daily_config]?.label ?? p.dataKey}
          </span>
          <span className="ml-auto font-medium text-foreground">{p.value.toLocaleString()}</span>
        </div>
      ))}
    </div>
  )
}

/**
 * @description generic pie chart tooltip
 * @param active   - recharts active flag
 * @param payload  - recharts payload
 * @returns {JSX.Element | null}
 */
function PieTooltip({
  active,
  payload,
}: {
  active ?: boolean
  payload?: { name: string; value: number; payload: { percent: number } }[]
}) {
  if (!active || !payload?.length) return null
  const p = payload[0]
  return (
    <div className="rounded-xl border border-foreground/[0.08] bg-surface-secondary px-3 py-2 shadow-xl text-xs">
      <span className="text-foreground/60">{p.name}</span>
      <span className="ml-3 font-medium text-foreground">{p.value.toLocaleString()}</span>
      <span className="ml-1.5 text-foreground/40">({(p.payload.percent * 100).toFixed(1)}%)</span>
    </div>
  )
}

// !!! PIE LEGEND !!! \\

/**
 * @description small legend row for pie charts
 * @param {{ items: { name: string; value: number; color: string }[] }} props
 * @returns {JSX.Element}
 */
function PieLegend({ items }: { items: { name: string; value: number; color: string }[] }) {
  const total = items.reduce((s, i) => s + i.value, 0)
  return (
    <div className="flex flex-col gap-1.5 mt-3">
      {items.map(item => (
        <div key={item.name} className="flex items-center gap-2 text-xs">
          <span className="w-2 h-2 rounded-[2px] shrink-0" style={{ background: item.color }} />
          <span className="text-foreground/60 flex-1">{item.name}</span>
          <span className="font-medium text-foreground">{item.value.toLocaleString()}</span>
          <span className="text-foreground/35 w-10 text-right">
            {total > 0 ? `${((item.value / total) * 100).toFixed(1)}%` : '—'}
          </span>
        </div>
      ))}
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

// !!! PAGE !!! \\

/**
 * @description overview page — analytics dashboard
 * @returns {JSX.Element}
 */
export default function DashboardPage() {
  const [chart_inner,    set_chart_inner]    = useState<'chart' | 'scripts'>('chart')
  const [period,         set_period]         = useState<'24h' | '7d' | '30d'>('30d')
  const [daily_period,   set_daily_period]   = useState<'24h' | '7d'>('7d')
  const [active_bar_idx, set_active_bar_idx] = useState<number | null>(null)
  const [overview,       set_overview]       = useState<analytics_overview_response | null>(null)
  const [projects,       set_projects]       = useState<account_project[]>([])
  const [loading,        set_loading]        = useState(true)
  const [game_icons,     set_game_icons]     = useState<Record<string, string>>({})
  const [announcements,  set_announcements]  = useState<announcement_item[]>([])

  const { user } = useSession()

  // - single effect: initial fetch + 60s poll. AbortController cancels in-flight on unmount/StrictMode rerun, - \\
  // - so only one /details request actually completes per mount cycle - \\
  useEffect(() => {
    if (!user?.sub) return

    const controller = new AbortController()
    let   is_initial = true

    const __fetch = () => {
      fetch(`/api/v3/accounts/${user.sub}/details`, { signal: controller.signal })
        .then(r => r.json())
        .then((env: { success: boolean; data: account_details_response }) => {
          if (controller.signal.aborted) return
          if (env.success && env.data) {
            set_overview(env.data.analytics)
            set_projects(env.data.projects)
          }
        })
        .catch(err => { if (err?.name !== 'AbortError') console.error(err) })
        .finally(() => {
          if (is_initial && !controller.signal.aborted) {
            set_loading(false)
            is_initial = false
          }
        })
    }

    __fetch()
    const __id = setInterval(__fetch, 60_000)

    return () => {
      controller.abort()
      clearInterval(__id)
    }
  }, [user?.sub])

  // - dashboard-mount system probes: announcement (banners) + 2 jokey liveness pings. fired once - \\
  // - per mount; aborts on unmount so StrictMode reruns don't double-fire in dev.                - \\
  useEffect(() => {
    if (!user?.sub) return

    const __ctrl = new AbortController()

    fetch('/api/v3/system/announcement', { signal: __ctrl.signal })
      .then(r => r.json())
      .then((env: { success: boolean; data: announcement_response }) => {
        if (__ctrl.signal.aborted) return
        if (env.success && env.data && Array.isArray(env.data.list)) set_announcements(env.data.list)
      })
      .catch(err => { if (err?.name !== 'AbortError') console.error('[announcement]', err) })

    fetch('/api/v3/system/guatakutdidarderdorjir', { signal: __ctrl.signal })
      .then(r => r.json())
      .then(res => { if (!__ctrl.signal.aborted) console.log('[ - SYS PROBE - ]', res) })
      .catch(err => { if (err?.name !== 'AbortError') console.error('[guatakut]', err) })

    fetch('/api/v3/system/checkmasiidupapakaga', { signal: __ctrl.signal })
      .then(r => r.json())
      .then(res => { if (!__ctrl.signal.aborted) console.log('[ - SYS HEALTH - ]', res) })
      .catch(err => { if (err?.name !== 'AbortError') console.error('[checkidup]', err) })

    return () => __ctrl.abort()
  }, [user?.sub])

  const exec_chart         = overview?.execution_chart          ?? []
  const script_chart       = overview?.script_chart             ?? []
  const exec_top           = overview?.top_executors ?? {}
  const stats              = overview?.stats
  const platform_pie       = overview?.platform_pie             ?? []
  const executor_pie       = overview?.executor_pie             ?? []
  const top_region         = overview?.top_region               ?? []
  const daily_chart        = overview?.daily_chart              ?? []
  const top_games          = overview?.top_games                ?? []
  const hourly_exec_chart  = overview?.hourly_exec_chart        ?? []
  const hourly_script_chart= overview?.hourly_script_chart      ?? []
  const hourly_daily_chart = overview?.hourly_daily_chart       ?? []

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

  // - fetch roblox game thumbnails once top_games are available - \\
  useEffect(() => {
    if (!top_games.length) return
    const pids = top_games.map(g => String(g.pid)).join(',')
    fetch(`/api/v3/roblox/thumbnails?pids=${pids}`)
      .then(r => r.json())
      .then((env: { success: boolean; data?: { thumbnails?: Record<string, string> } }) => {
        if (env.success && env.data?.thumbnails) set_game_icons(env.data.thumbnails)
      })
      .catch(() => {})
  }, [top_games.length])

  // - derive period-sliced exec chart (24h uses hourly; others slice zero-filled 30-day array) - \\
  const exec_data   = period === '24h'
    ? hourly_exec_chart
    : period === '7d'
    ? exec_chart.slice(-7)
    : exec_chart.slice(-30)

  const script_data = period === '24h'
    ? hourly_script_chart
    : period === '7d'
    ? script_chart.slice(-7)
    : script_chart.slice(-30)

  const daily_data     = daily_period === '24h' ? __fill_24h_slots(hourly_daily_chart) : daily_chart.slice(-7)
  const __daily_now_ts = daily_period === '24h' && daily_data.length > 0 ? daily_data[daily_data.length - 1]?.ts : undefined
  const __daily_ticks  = daily_period === '24h' && daily_data.length > 0
    ? (() => {
        const n    = daily_data.length
        const step = Math.max(1, Math.ceil(n / 5))
        const idxs = new Set<number>()
        for (let i = 0; i < n; i += step) idxs.add(i)
        idxs.add(n - 1)
        return Array.from(idxs).sort((a, b) => a - b).map(i => daily_data[i]?.ts).filter((v): v is number => v != null)
      })()
    : undefined

  const top_region_display = top_region.map(r => ({ ...r, region: r.region === 'XX' ? 'N/A' : r.region }))
  const region_total = top_region_display.reduce((s, r) => s + r.count, 0)
  const daily_total  = daily_data.reduce((s, d) => s + d.total, 0)
  const daily_unique = daily_data.reduce((s, d) => s + d.unique, 0)

  // - 24h period always uses hourly data → show HH:mm ticks - \\
  const exec_is_intraday = period === '24h'

  // - intraday (24h) uses local timezone so "now" shows user's current hour - \\
  // - daily uses UTC since timestamps are midnight UTC (avoids off-by-one-day at DST boundaries) - \\
  const __exec_tick_fmt = (v: number) =>
    exec_is_intraday
      ? new Date(v * 1000).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
      : new Date(v * 1000).toLocaleDateString('en-GB', { month: 'short', day: 'numeric', timeZone: 'UTC' })

  // - build script line config dynamically from project scripts - \\
  const scripts_line_config = useMemo<ChartConfig>(() => {
    const all_scripts = projects.flatMap(p => p.scripts)
    return Object.fromEntries(
      all_scripts.map((s, i) => [
        `sc_${s.uuid.replace(/-/g, '')}`,
        { label: s.name, color: __script_palette[i % __script_palette.length] },
      ])
    )
  }, [projects])

  // - normalize script data: fill missing script keys with 0 so recharts draws a
  //   continuous stroke from the first to the last point (missing key = gap in line).
  //   for multi-day periods also trim leading all-zero rows so the chart fills from left. - \\
  const trimmed_script_data = useMemo(() => {
    const keys = Object.keys(scripts_line_config)
    if (!keys.length) return script_data

    const filled = script_data.map(pt => {
      const p: Record<string, number> = { t_unix: pt.t_unix }
      for (const k of keys) p[k] = ((pt as any)[k] ?? 0)
      return p as typeof pt
    })

    if (period === '24h') return filled
    const first = filled.findIndex(pt => keys.some(k => pt[k] > 0))
    if (first <= 0) return filled
    return filled.slice(Math.max(0, first - 1))
  }, [script_data, scripts_line_config, period])

  const exec_peak = exec_data.length
    ? Math.max(...exec_data.map(d => d.desktop + d.mobile))
    : 0

  return (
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
      <div className="flex items-center gap-2.5">
        <GraphNewUp size={18} color="currentColor" className="text-foreground/50" />
        <span className="text-base font-medium text-foreground/80" style={{ letterSpacing: '-0.3px' }}>
          Analytics
        </span>
      </div>

      {/* - stat cards: today's hourly sparkline + day-over-day trend - */}
      <div className="grid grid-cols-2 xl:grid-cols-4 gap-3">
        {(() => {

          // - today's hourly series for the sparkline - \\
          const __exec_today_series  = hourly_exec_chart.map(d => ({ v: d.desktop + d.mobile }))
          const __users_today_series = hourly_daily_chart.map(d => ({ v: d.unique }))
          const __ban_today_series   = hourly_exec_chart.map(() => ({ v: 0 }))

          // - today vs yesterday totals — drives the trend badge - \\
          // - executions: chart-based (daily aggregates) since they only "happen" on a given day - \\
          // - users / banned: cumulative counts, so we use backend snapshots for yesterday's totals - \\
          const __exec_today    = __exec_today_series.reduce((s, d) => s + d.v, 0)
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
            { label: 'Total Executions', value: (stats?.t_exc            ?? 0).toLocaleString(), spark: __exec_today_series,  color: '#3b82f6', trend: __day_trend(__exec_today,    __exec_yest),   accent: true,  sk_w: 'w-24', sk_lbl: 'w-28' },
            { label: 'Total Users',      value: String(__users_total),                             spark: __users_today_series, color: '#10b981', trend: __day_trend(__users_total,  __users_yest),  accent: false, sk_w: 'w-14', sk_lbl: 'w-20' },
            { label: 'Executions Today', value: String(stats?.t_execution_today ?? 0),           spark: __exec_today_series,  color: '#f59e0b', trend: __day_trend(__exec_today,    __exec_yest),   accent: false, sk_w: 'w-14', sk_lbl: 'w-28' },
            { label: 'Crackers Banned',  value: String(__banned_total),                            spark: __ban_today_series,   color: '#ef4444', trend: __day_trend(__banned_total, __banned_yest), accent: false, sk_w: 'w-14', sk_lbl: 'w-28' },
          ]

          return __cards.map((card, idx) => (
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
                    <div
                      className="h-5 w-full opacity-60"
                      style={{
                        maskImage      : 'linear-gradient(90deg, transparent 0%, black 12%, black 88%, transparent 100%)',
                        WebkitMaskImage: 'linear-gradient(90deg, transparent 0%, black 12%, black 88%, transparent 100%)',
                      }}
                    >
                      <ResponsiveContainer width="100%" height="100%">
                        <AreaChart data={card.spark} margin={{ left: 0, right: 0, top: 3, bottom: 0 }}>
                          <defs>
                            <linearGradient id={`__spark_grad_${idx}`} x1="0" y1="0" x2="0" y2="1">
                              <stop offset="0%"   stopColor={card.color} stopOpacity={0.55} />
                              <stop offset="50%"  stopColor={card.color} stopOpacity={0.18} />
                              <stop offset="100%" stopColor={card.color} stopOpacity={0}    />
                            </linearGradient>
                          </defs>
                          <Area
                            type             ="monotone"
                            dataKey          ="v"
                            stroke           ={card.color}
                            strokeWidth      ={1.75}
                            strokeLinecap    ="round"
                            strokeLinejoin   ="round"
                            fill             ={`url(#__spark_grad_${idx})`}
                            isAnimationActive={false}
                          />
                        </AreaChart>
                      </ResponsiveContainer>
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
              <div className="px-4 pt-1 pb-2">
                <Skeleton className="h-[250px] w-full rounded-xl" />
              </div>
            ) : (
              <ChartContainer config={__exec_line_config} className="h-[250px] w-full">
                <AreaChart
                  data  ={exec_data}
                  margin={{ left: -20, right: 4, top: 8, bottom: 0 }}
                >
                  <defs>
                    <linearGradient id="fill_desktop" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%"  stopColor="var(--color-desktop)" stopOpacity={0.35} />
                      <stop offset="95%" stopColor="var(--color-desktop)" stopOpacity={0.02} />
                    </linearGradient>
                    <linearGradient id="fill_mobile" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%"  stopColor="var(--color-mobile)" stopOpacity={0.35} />
                      <stop offset="95%" stopColor="var(--color-mobile)" stopOpacity={0.02} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid vertical={false} stroke="color-mix(in oklab, var(--foreground) 4%, transparent)" />
                  <XAxis
                    dataKey      ="t_unix"
                    tickLine     ={false}
                    axisLine     ={false}
                    tickMargin   ={8}
                    minTickGap   ={32}
                    tickFormatter={__exec_tick_fmt}
                    tick={{ fill: 'color-mix(in oklab, var(--foreground) 18%, transparent)', fontSize: 11 }}
                  />
                  <RechartsTooltip
                    cursor={false}
                    content={(props: any) => (
                      <ExecTooltipContent
                        active      ={props.active}
                        payload     ={props.payload}
                        label       ={props.label}
                        exec_top    ={exec_top}
                        is_intraday ={exec_is_intraday}
                      />
                    )}
                  />
                  {/* - stackId removed (was 'a' on both): stacked rendering made Mobile (72) and Desktop (3) - */}
                  {/* - look indistinguishable because the desktop area sat on top of the mobile area, only - */}
                  {/* - 3 units higher than the mobile boundary line at peak hours. now plotted as separate - */}
                  {/* - overlapping areas — Mobile dominates the Y-axis, Desktop sits low and clearly       - */}
                  {/* - distinct so the trend comparison is actually readable. tooltip + Peak title keep     - */}
                  {/* - using the sum (total).                                                              - */}
                  <Area
                    dataKey    ="mobile"
                    type       ="monotone"
                    fill       ="url(#fill_mobile)"
                    stroke     ="var(--color-mobile)"
                    strokeWidth={2}
                  />
                  <Area
                    dataKey    ="desktop"
                    type       ="monotone"
                    fill       ="url(#fill_desktop)"
                    stroke     ="var(--color-desktop)"
                    strokeWidth={2}
                  />
                </AreaChart>
              </ChartContainer>
            )}
            <div className="px-5 pb-4 flex items-center gap-4">
              {Object.entries(__exec_line_config).map(([key, cfg]) => (
                <div key={key} className="flex items-center gap-1.5">
                  <span className="w-2 h-2 rounded-full shrink-0" style={{ background: cfg.color }} />
                  <span className="text-xs text-foreground/35">{cfg.label}</span>
                </div>
              ))}
            </div>
          </div>
        ) : (
          <div>
            {loading ? (
              <div className="px-4 pt-1 pb-2">
                <Skeleton className="h-[250px] w-full rounded-xl" />
              </div>
            ) : (
              <ChartContainer config={scripts_line_config} className="h-[250px] w-full">
                <AreaChart data={trimmed_script_data} margin={{ left: -20, right: 4, top: 8, bottom: 0 }}>
                  <defs>
                    {Object.entries(scripts_line_config).map(([key, cfg]) => (
                      <linearGradient key={key} id={`fill_sc_${key}`} x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%"  stopColor={(cfg as any).color} stopOpacity={0.35} />
                        <stop offset="95%" stopColor={(cfg as any).color} stopOpacity={0.02} />
                      </linearGradient>
                    ))}
                  </defs>
                  <CartesianGrid vertical={false} stroke="color-mix(in oklab, var(--foreground) 4%, transparent)" />
                  <YAxis hide domain={[0, 'auto']} padding={{ top: 8, bottom: 4 }} />
                  <XAxis
                    dataKey      ="t_unix"
                    tickLine     ={false}
                    axisLine     ={false}
                    tickMargin   ={8}
                    minTickGap   ={32}
                    tickFormatter={__exec_tick_fmt}
                    tick={{ fill: 'color-mix(in oklab, var(--foreground) 18%, transparent)', fontSize: 11 }}
                  />
                  <RechartsTooltip
                    cursor ={false}
                    content={(props: any) => (
                      <ScriptsTooltipContent
                        active         ={props.active}
                        payload        ={props.payload}
                        label          ={props.label}
                        scripts_config ={scripts_line_config}
                        is_intraday    ={exec_is_intraday}
                      />
                    )}
                  />
                  {Object.keys(scripts_line_config).map(key => (
                    <Area
                      key        ={key}
                      dataKey    ={key}
                      type       ="monotone"
                      fill       ={`url(#fill_sc_${key})`}
                      stroke     ={(scripts_line_config[key] as any).color}
                      strokeWidth={2}
                    />
                  ))}
                </AreaChart>
              </ChartContainer>
            )}
            <div className="px-5 pb-4 flex items-center gap-4">
              {Object.entries(scripts_line_config).map(([key, cfg]) => (
                <div key={key} className="flex items-center gap-1.5">
                  <span className="w-2 h-2 rounded-full shrink-0" style={{ background: (cfg as any).color }} />
                  <span className="text-xs text-foreground/35">{cfg.label as string}</span>
                </div>
              ))}
            </div>
          </div>
        )}
      </Card>

      {/* - row 1: daily activity bar chart + platform pie - */}
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">

        {/* - daily bar chart (2/3 width) - */}
        <Card className="xl:col-span-2">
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
              <Skeleton className="h-[220px] w-full rounded-xl" />
            ) : (
              <ChartContainer config={__bar_daily_config} className="h-[220px] w-full">
                <BarChart
                  data          ={daily_data}
                  barCategoryGap={daily_period === '24h' ? '15%' : '30%'}
                  onMouseLeave  ={() => set_active_bar_idx(null)}
                >
                  <CartesianGrid vertical={false} stroke="color-mix(in oklab, var(--foreground) 4%, transparent)" />
                  <XAxis
                    dataKey      ={daily_period === '24h' ? 'ts' : 'date'}
                    axisLine     ={false}
                    tickLine     ={false}
                    tickMargin   ={8}
                    ticks        ={__daily_ticks}
                    interval     ={daily_period === '24h' ? 0 : 0}
                    tick         ={daily_period === '24h'
                      ? ({ x, y, payload }: any) => (
                          <text
                            x        ={x}
                            y        ={y + 8}
                            textAnchor="middle"
                            fontSize ={10}
                            fill     ={payload.value === __daily_now_ts ? 'rgba(99,179,237,0.9)' : 'color-mix(in oklab, var(--foreground) 30%, transparent)'}
                          >
                            {payload.value === __daily_now_ts
                              ? 'now'
                              : new Date(payload.value * 1000).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}
                          </text>
                        )
                      : undefined}
                  />
                  <RechartsTooltip
                    content={<BarTooltip is_intraday={daily_period === '24h'} />}
                    cursor ={{ fill: 'color-mix(in oklab, var(--foreground) 3%, transparent)', radius: 4 }}
                  />
                  <Bar
                    dataKey   ="total"
                    stackId   ="a"
                    fill      ="#3b82f6"
                    radius    ={[14, 14, 0, 0]}
                    maxBarSize={28}
                    onMouseEnter={(_, idx) => set_active_bar_idx(idx)}
                  >
                    {daily_data.map((_, i) => (
                      <Cell
                        key  ={i}
                        fill ={active_bar_idx === null || active_bar_idx === i ? '#3b82f6' : 'rgba(59,130,246,0.35)'}
                      />
                    ))}
                  </Bar>
                  <Bar
                    dataKey   ="unique"
                    stackId   ="b"
                    fill      ="#06b6d4"
                    radius    ={[14, 14, 0, 0]}
                    maxBarSize={28}
                    onMouseEnter={(_, idx) => set_active_bar_idx(idx)}
                  >
                    {daily_data.map((_, i) => (
                      <Cell
                        key  ={i}
                        fill ={active_bar_idx === null || active_bar_idx === i ? '#06b6d4' : 'rgba(6,182,212,0.35)'}
                      />
                    ))}
                  </Bar>
                  {daily_period === '24h' && __daily_now_ts != null && (
                    <ReferenceLine
                      x            ={__daily_now_ts}
                      stroke       ="rgba(99,179,237,0.35)"
                      strokeDasharray="3 3"
                    />
                  )}
                </BarChart>
              </ChartContainer>
            )}
            {/* - legend - */}
            <div className="flex items-center gap-5 mt-3 px-1 text-xs text-foreground/50">
              <span className="flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-[2px] bg-blue-500" />
                Total Execs
                <span className="text-foreground font-medium ml-1">{daily_total.toLocaleString()}</span>
              </span>
              <span className="flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-[2px] bg-cyan-400" />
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
                <div className="mx-auto rounded-full animate-pulse w-[160px] h-[160px]" style={{ border: '24px solid color-mix(in oklab, var(--foreground) 7%, transparent)' }} />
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
            ) : platform_pie.length === 0 ? (
              <div className="flex items-center justify-center h-[180px] text-xs text-foreground/25">no data yet</div>
            ) : (
              <>
                <div className="flex justify-center">
                  <ResponsiveContainer width="100%" height={180}>
                    <PieChart>
                      <Pie
                        data        ={platform_pie}
                        cx          ="50%"
                        cy          ="50%"
                        innerRadius ={52}
                        outerRadius ={80}
                        paddingAngle={3}
                        dataKey     ="value"
                        nameKey     ="name"
                        strokeWidth ={0}
                      >
                        {platform_pie.map((_, i) => (
                          <Cell key={i} fill={__pie_platform_colors[i]} />
                        ))}
                      </Pie>
                      <RechartsTooltip content={<PieTooltip />} />
                    </PieChart>
                  </ResponsiveContainer>
                </div>
                <PieLegend items={platform_pie.map((d, i) => ({ name: d.name, value: d.value, color: __pie_platform_colors[i] }))} />
              </>
            )}
          </Card.Content>
        </Card>

      </div>

      {/* - row 2: top region horizontal bar + executor breakdown pie - */}
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">

        {/* - top region (2/3 width) - */}
        <Card className="xl:col-span-2">
          <Card.Header>
            <Card.Title style={{ letterSpacing: '-0.3px' }}>Top Region</Card.Title>
            <Card.Description className="mt-0.5">Executions by country / region</Card.Description>
          </Card.Header>
          <Card.Content>
            {loading ? (
              <Skeleton className="h-[220px] w-full rounded-xl" />
            ) : top_region_display.length === 0 ? (
              <div className="flex items-center justify-center h-[220px] text-xs text-foreground/25">no data yet</div>
            ) : (
              <ChartContainer config={__region_config} className="h-65 w-full">
                <BarChart
                  data  ={top_region_display}
                  layout="vertical"
                  margin={{ left: 4, right: 16, top: 4, bottom: 4 }}
                >
                  <CartesianGrid horizontal={false} vertical stroke="color-mix(in oklab, var(--foreground) 4%, transparent)" />
                  <XAxis
                    type        ="number"
                    dataKey     ="count"
                    axisLine    ={false}
                    tickLine    ={false}
                    tickMargin  ={8}
                    tickCount   ={5}
                    tick        ={{ fill: 'color-mix(in oklab, var(--foreground) 35%, transparent)', fontSize: 11 }}
                  />
                  <YAxis
                    dataKey   ="region"
                    type      ="category"
                    tickLine  ={false}
                    axisLine  ={false}
                    tickMargin={8}
                    width     ={44}
                    tick      ={{ fill: 'color-mix(in oklab, var(--foreground) 55%, transparent)', fontSize: 12 }}
                  />
                  <RechartsTooltip
                    cursor ={{ fill: 'color-mix(in oklab, var(--foreground) 3%, transparent)' }}
                    content={({ active, payload, label }) => {
                      if (!active || !payload?.length) return null
                      return (
                        <div className="rounded-xl border border-foreground/[0.08] bg-surface-secondary px-3 py-2 shadow-xl text-xs">
                          <span className="text-foreground/60">{label}</span>
                          <span className="ml-3 font-medium text-foreground">{payload[0].value?.toLocaleString()}</span>
                          <span className="ml-1.5 text-foreground/40">
                            ({region_total > 0 ? `${(((payload[0].value as number) / region_total) * 100).toFixed(1)}%` : '—'})
                          </span>
                        </div>
                      )
                    }}
                  />
                  <Bar dataKey="count" fill="#3b82f6" radius={[2, 7, 7, 2]} maxBarSize={14} />
                </BarChart>
              </ChartContainer>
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
                <div className="mx-auto rounded-full animate-pulse w-[136px] h-[136px]" style={{ border: '20px solid color-mix(in oklab, var(--foreground) 7%, transparent)' }} />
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
            ) : executor_pie.length === 0 ? (
              <div className="flex items-center justify-center h-[160px] text-xs text-foreground/25">no data yet</div>
            ) : (
              <>
                <div className="flex justify-center">
                  <ResponsiveContainer width="100%" height={160}>
                    <PieChart>
                      <Pie
                        data        ={executor_pie}
                        cx          ="50%"
                        cy          ="50%"
                        innerRadius ={44}
                        outerRadius ={68}
                        paddingAngle={3}
                        dataKey     ="value"
                        nameKey     ="name"
                        strokeWidth ={0}
                      >
                        {executor_pie.map((_, i) => (
                          <Cell key={i} fill={__pie_exec_colors[i % __pie_exec_colors.length]} />
                        ))}
                      </Pie>
                      <RechartsTooltip content={<PieTooltip />} />
                    </PieChart>
                  </ResponsiveContainer>
                </div>
                <PieLegend items={executor_pie.map((d, i) => ({ name: d.name, value: d.value, color: __pie_exec_colors[i % __pie_exec_colors.length] }))} />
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
              ? <div className="flex items-center justify-center py-10 text-xs text-foreground/25">no data yet</div>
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
              <Table.Content>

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
  )
}


