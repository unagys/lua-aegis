'use client'

// - per-script analytics VIEW — presentational. deliberately built from the same pieces as              - \\
// - components/dashboard/dashboard_overview: same stat-card row (value + trend badge + sparkline), same  - \\
// - three-column row grid, same chart cards and empty states. only the CONTENT is script-scoped, so the  - \\
// - Analytics tab under Projects reads as the Overview page rather than a modal panel.                   - \\
// - NO fetching and NO session: the page container owns both.                                            - \\
import { useMemo, useState }   from 'react'
import Image                    from 'next/image'
import { AreaChart, Area }     from '@/components/charts/area-chart'
import { LineChart }           from '@/components/charts/line-chart'
import { LineChartLoading }    from '@/components/charts/line-chart-loading'
import { Line }                from '@/components/charts/line'
import { XAxis }               from '@/components/charts/x-axis'
import { Grid }                from '@/components/charts/grid'
import { ChartTooltip }        from '@/components/charts/tooltip'
import { PieChart }            from '@/components/charts/pie-chart'
import { PieChartLoading }     from '@/components/charts/pie-chart-loading'
import { PieCenter }           from '@/components/charts/pie-center'
import { PieTooltip }          from '@/components/charts/pie-tooltip'
import { Card }                from '@hui-component/card'
import { Tabs }                from '@hui-component/tabs'
import { Table }               from '@hui-component/table'
import { Chip }                from '@hui-component/chip'
import { Avatar }              from '@hui-component/avatar'
import { Button }              from '@hui-component/button'
import { Dropdown, Label }     from '@hui-component/dropdown'
import { toast }               from '@hui-component/toast'
import { Skeleton }            from '@hui-component/skeleton'
import { Tooltip }             from '@hui-component/tooltip'
import { GraphNewUp,
         AltArrowUp,
         AltArrowDown,
         DangerTriangle,
         Cpu,
         Stopwatch,
         UsersGroupTwoRounded,
         InfoCircle,
         Gamepad }             from '@solar-icons/react'
import type { IconProps }      from '@solar-icons/react'
import type { ComponentType }  from 'react'
import { cn }                  from '@/lib/utils'
import { DiscordAvatarImage }  from '@/components/discord_avatar'
import type { script_analytics_response,
              script_account_row }        from '@/models'

export type script_analytics_range = 7 | 30

// - which identity the Active Accounts table lists: one row per claimed key (its linked Discord - \\
// - account) or one row per Roblox UserId that key has executed under.                          - \\
type account_filter = 'discord' | 'roblox'

export interface script_analytics_overview_props {
  data           : script_analytics_response | null
  loading        : boolean
  error          : boolean
  range          : script_analytics_range
  // - the script this page is about; the heading reads "<name>'s Analytics". - \\
  script_name    : string
}

// - same palette the overview uses for its executor pie, so the two pages never disagree on colour. - \\
const __pie_exec_colors = ['#3b82f6', '#06b6d4', '#f59e0b', '#8b5cf6', '#6b7280']

// - single series colour + chart margin, shared by the trend chart and its legend. - \\
const __series_exec    = '#3b82f6'
// - failure lines, in the order fail_series arrives (biggest first). - \\
const __series_failure = ['#ef4444', '#f59e0b', '#8b5cf6']
const __trend_margin   = { top: 12, right: 14, bottom: 30, left: 14 }

// !!! HELPERS !!! \\

/**
 * @description seconds with two decimals, or an em dash when the aggregate has no samples.
 * @param {number | null | undefined} seconds
 * @returns {string}
 */
function fmt_seconds(seconds: number | null | undefined): string {

  return seconds == null ? '—' : `${seconds.toFixed(2)}s`

}

/**
 * @description FPS with one decimal, or an em dash when the window was never sampled.
 * @param {number | null | undefined} fps
 * @returns {string}
 */
function fmt_fps(fps: number | null | undefined): string {

  return fps == null ? '—' : fps.toFixed(1)

}

/**
 * @description how long a live session has been running ("just started", "14m", "2h 05m").
 * @param {number | null | undefined} started_unix_s
 * @returns {string}
 */
function fmt_uptime(started_unix_s: number | null | undefined): string {

  if (started_unix_s == null) return '—'
  const __seconds = Math.max(0, Math.floor(Date.now() / 1000) - started_unix_s)
  if (__seconds < 60) return 'just started'
  const __minutes = Math.floor(__seconds / 60)
  if (__minutes < 60) return `${__minutes}m`
  return `${Math.floor(__minutes / 60)}h ${String(__minutes % 60).padStart(2, '0')}m`

}

// - one row of either view. the Discord view collapses a player's parallel sessions into one line, so - \\
// - it carries an instance count; the Roblox view is one line per session.                            - \\
type account_view_row = script_account_row & { row_key: string; instances: number }

/**
 * @description per-row detail menu. read-only: copy the identifiers, or jump to the Users page where
 *   the key can actually be managed. mirrors the ⋯ menus on the Projects and Users tables.
 * @param {{ row: account_view_row }} props
 * @returns {JSX.Element}
 */
function AccountRowActions({ row }: { row: account_view_row }) {

  const copy = (value: string | null, label: string): void => {
    if (!value) return
    navigator.clipboard.writeText(value)
      .then(() => toast.success(`${label} copied`))
      .catch(() => {})
  }

  return (
    <Dropdown>
      <Button isIconOnly variant="ghost" size="sm" aria-label="Account actions">
        <svg width="15" height="15" viewBox="0 0 15 15" fill="none">
          <circle cx="3"   cy="7.5" r="1.3" fill="currentColor" opacity="0.45" />
          <circle cx="7.5" cy="7.5" r="1.3" fill="currentColor" opacity="0.45" />
          <circle cx="12"  cy="7.5" r="1.3" fill="currentColor" opacity="0.45" />
        </svg>
      </Button>
      <Dropdown.Popover placement="bottom end">
        <Dropdown.Menu onAction={key => {
          if (key === 'copy-discord') copy(row.discord_id, 'Discord ID')
          if (key === 'copy-roblox')  copy(row.roblox_uid, 'Roblox UserId')
          if (key === 'copy-session') copy(row.session_id, 'Session ID')
          if (key === 'open-users')   window.location.assign('/users')
        }}>
          {row.discord_id && <Dropdown.Item id="copy-discord" textValue="Copy Discord ID"><Label>Copy Discord ID</Label></Dropdown.Item>}
          {row.roblox_uid && <Dropdown.Item id="copy-roblox"  textValue="Copy Roblox UserId"><Label>Copy Roblox UserId</Label></Dropdown.Item>}
          <Dropdown.Section>
            <Dropdown.Item id="copy-session" textValue="Copy Session ID"><Label>Copy Session ID</Label></Dropdown.Item>
            <Dropdown.Item id="open-users"   textValue="Manage in Users"><Label>Manage in Users</Label></Dropdown.Item>
          </Dropdown.Section>
        </Dropdown.Menu>
      </Dropdown.Popover>
    </Dropdown>
  )

}

/**
 * @description day-over-day percentage change, or null when there is nothing to compare.
 * @param {number} today
 * @param {number} yesterday
 * @returns {number | null}
 */
function day_trend(today: number, yesterday: number): number | null {

  if (today === yesterday) return null
  if (yesterday === 0)     return today > 0 ? 100 : null
  return ((today - yesterday) / yesterday) * 100

}

/**
 * @description placeholder shown when a card has no rows yet. holds the height of the chart it
 *   replaces so the grid never reflows once real data lands. mirrors the overview's empty state.
 * @param {{ icon: ComponentType<IconProps>, title: string, hint: string, className?: string }} props
 * @returns {JSX.Element}
 */
function ChartEmptyState({ icon: IconGlyph, title, hint, className }: {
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

/**
 * @description legend rows under a pie, with share of total. same shape as the overview's legend.
 * @param {{ items: { label: string; value: number; color: string }[] }} props
 * @returns {JSX.Element}
 */
function PieLegend({ items }: { items: { label: string; value: number; color: string }[] }) {

  const total = items.reduce((sum, item) => sum + item.value, 0)

  return (
    <div className="flex flex-col gap-1.5 mt-3">
      {items.map(item => (
        <div key={item.label} className="flex items-center gap-2 text-xs">
          <span className="w-2 h-2 rounded-[2px] shrink-0" style={{ background: item.color }} />
          <span className="text-foreground/60 flex-1 truncate">{item.label}</span>
          <span className="font-medium text-foreground">{item.value.toLocaleString()}</span>
          <span className="text-foreground/35 w-10 text-right">
            {total > 0 ? `${((item.value / total) * 100).toFixed(1)}%` : '—'}
          </span>
        </div>
      ))}
    </div>
  )

}

// !!! VIEW !!! \\

/**
 * @description script-scoped analytics dashboard: execution trend, the failure funnel behind "why
 *   users cannot run this", and loader vs script performance including the script's own FPS cost.
 * @param {script_analytics_overview_props} props
 * @returns {JSX.Element}
 */
export function ScriptAnalyticsOverview({
  data,
  loading,
  error,
  range,
  script_name,
}: script_analytics_overview_props) {

  // - same responsive grids as the overview page. - \\
  const __cards_grid = 'grid grid-cols-2 xl:grid-cols-4 gap-3'
  const __row_grid   = 'grid grid-cols-1 xl:grid-cols-3 gap-4'
  const __col_span2  = 'xl:col-span-2'

  const totals = data?.totals
  const perf   = data?.perf
  // - memoised so the `?? []` fallback doesn't hand the derivations below a fresh array every render. - \\
  const daily = useMemo(() => data?.daily ?? [], [data?.daily])

  // - one line per series. success first, then the failure codes the endpoint chose. - \\
  const trend_series = useMemo(() => [
    { key: 'success', label: 'Successful runs', color: __series_exec },
    ...(data?.fail_series ?? []).map((series, i) => ({
      key  : `f_${series.code}`,
      label: series.label,
      color: __series_failure[i % __series_failure.length],
    })),
  ], [data?.fail_series])

  // - x is a Date: the time-series chart shell scales on real dates, not label strings. - \\
  const trend_data = useMemo(
    () => daily.map(point => {
      const __row: Record<string, unknown> = { date: new Date(`${point.date}T00:00:00Z`), success: point.success }
      for (const [__code, __count] of Object.entries(point.failures)) __row[`f_${__code}`] = __count
      return __row
    }),
    [daily],
  )

  // - sparkline series for the stat cards: the same daily points, as an area. - \\
  const spark = useMemo(
    () => daily.map(point => ({ date: new Date(`${point.date}T00:00:00Z`), v: point.success })),
    [daily],
  )

  const executor_pie = useMemo(
    () => (data?.executors ?? []).slice(0, 5).map((row, i) => ({
      label: row.name,
      value: row.count,
      color: __pie_exec_colors[i % __pie_exec_colors.length],
    })),
    [data?.executors],
  )

  const __today     = daily.length > 0 ? daily[daily.length - 1].success : 0
  const __yesterday = daily.length > 1 ? daily[daily.length - 2].success : 0

  const [account_filter, set_account_filter] = useState<account_filter>('discord')
  const accounts = data?.accounts
  const kicks    = data?.kicks

  // - Discord view: collapse a player's parallel sessions into one line and count them, keeping the - \\
  // - newest session's executor and start time (rows arrive newest first).                          - \\
  const discord_rows = useMemo(() => {

    const __seen = new Map<string, account_view_row>()
    for (const __row of accounts?.rows ?? []) {
      const __key = __row.discord_id ?? __row.user_id ?? __row.session_id
      const __hit = __seen.get(__key)
      if (__hit) __hit.instances += 1
      else       __seen.set(__key, { ...__row, row_key: __key, instances: 1 })
    }
    return [...__seen.values()]

  }, [accounts?.rows])

  // - performance summary as data, so the card renders one Table instead of hand-built boxes. - \\
  const perf_rows = useMemo(() => {

    // - labels stay short: this card sits in the narrow third of the row, and a long metric name wraps - \\
    // - to three lines there. the qualifier lives in the muted detail instead.                         - \\
    const __rows: { id: string; metric: string; value: string; detail: string; chip?: 'danger' | 'success' }[] = [
      { id: 'script',     metric: 'Your script',    value: fmt_seconds(perf?.script_s?.p50), detail: `p95 ${fmt_seconds(perf?.script_s?.p95)}` },
      { id: 'fps_before', metric: 'FPS before',     value: fmt_fps(perf?.fps_before?.avg),   detail: `min ${fmt_fps(perf?.fps_before?.min)}` },
      { id: 'fps_after',  metric: 'FPS after',      value: fmt_fps(perf?.fps_after?.avg),    detail: `min ${fmt_fps(perf?.fps_after?.min)}` },
    ]

    if (perf?.fps_delta_pct != null) {
      __rows.push({
        id    : 'fps_cost',
        metric: 'FPS cost',
        value : `${perf.fps_delta_pct > 0 ? '+' : ''}${perf.fps_delta_pct}%`,
        detail: '',
        chip  : perf.fps_delta_pct < -10 ? 'danger' : 'success',
      })
    }

    return __rows

  }, [perf])

  const cards = [
    { label: 'Executions Today', value: (totals?.executions_today ?? 0).toLocaleString(), color: '#3b82f6', trend: day_trend(__today, __yesterday), accent: true },
    { label: range === 7 ? 'Executions (7d)' : 'Executions (30d)', value: (totals?.executions_range ?? 0).toLocaleString(), color: '#06b6d4', trend: null, accent: false },
    { label: 'Active Accounts',  value: (totals?.active_sessions ?? 0).toLocaleString(), color: '#10b981', trend: null, accent: false },
    { label: 'Run Success',      value: totals?.success_rate_pct == null ? '—' : `${totals.success_rate_pct}%`, color: '#f59e0b', trend: null, accent: false },
  ]

  if (error) {
    return (
      <div className="w-full space-y-4">
        <Card>
          <Card.Content>
            <ChartEmptyState
              icon     ={DangerTriangle}
              title    ="Analytics unavailable"
              hint     ="The request failed. Reload the page; if it keeps failing, the analytics store is unreachable."
              className="min-h-[220px]"
            />
          </Card.Content>
        </Card>
      </div>
    )
  }

  return (
    <div className="w-full space-y-4">

      {/* - header: same shape as the overview page header - */}
      <div className="flex items-center gap-2.5">
        <GraphNewUp size={18} color="currentColor" className="text-foreground/50" />
        <span className="text-base font-medium text-foreground/80" style={{ letterSpacing: '-0.3px' }}>
          {script_name.trim().length > 0 ? script_name.trim() : 'Script'}&apos;s Analytics
        </span>
      </div>

      {/* - stat cards: value + day-over-day trend badge + sparkline - */}
      <div className={__cards_grid}>
        {cards.map(card => (
          <Card key={card.label} className={cn('relative overflow-hidden', card.accent && 'border-blue-500/20')}>
            <Card.Content className="p-0">
              {loading ? (
                <div className="flex flex-col gap-2 px-3 pt-3 pb-3">
                  <Skeleton className="h-4 w-28 rounded" />
                  <div className="flex items-center justify-between gap-2">
                    <Skeleton className="h-8 w-20 rounded-md" />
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
                      data     ={spark}
                      xDataKey ="date"
                      margin   ={{ top: 2, right: 0, bottom: 2, left: 0 }}
                      className="h-6"
                      style    ={{ aspectRatio: 'auto' }}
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
        ))}
      </div>

      {/* - row 1: execution trend + executor split - */}
      <div className={__row_grid}>

        <Card className={__col_span2}>
          <Card.Header>
            <Card.Title style={{ letterSpacing: '-0.3px' }}>Runs per day</Card.Title>
            <Card.Description className="mt-0.5">Successful runs against the rejections that stopped a run</Card.Description>
          </Card.Header>
          {/* - flex column + flex-1 chart: the neighbouring pie card is taller, and without this the - */}
          {/* - chart keeps its fixed height and leaves dead space at the bottom of this card.        - */}
          <Card.Content className="flex flex-col">
            {loading ? (
              <LineChartLoading
                className   ="h-full min-h-[220px] flex-1"
                aspectRatio ="auto"
                margin      ={__trend_margin}
              />
            ) : daily.every(point => point.success === 0) && trend_series.length === 1 ? (
              <ChartEmptyState
                icon     ={GraphNewUp}
                title    ="No executions in this window"
                hint     ="Runs land here from the daily rollup, so today's number fills in as the day goes on."
                className="min-h-[220px]"
              />
            ) : (
              <>
                <LineChart
                  data        ={trend_data}
                  xDataKey    ="date"
                  margin      ={__trend_margin}
                  aspectRatio ="auto"
                  className   ="h-full min-h-[220px] flex-1"
                >
                  <Grid horizontal vertical={false} />
                  <XAxis numTicks={5} />
                  {trend_series.map(series => (
                    <Line key={series.key} dataKey={series.key} stroke={series.color} strokeWidth={2} />
                  ))}
                  <ChartTooltip
                    showDots
                    rows={(p) => trend_series.map(series => ({
                      color: series.color,
                      label: series.label,
                      value: Number(p[series.key] ?? 0),
                    }))}
                  />
                </LineChart>
                {/* - same legend line the overview puts under its daily chart - */}
                <div className="flex items-center gap-4 flex-wrap mt-3 px-1 text-xs text-foreground/50">
                  {trend_series.map(series => (
                    <span key={series.key} className="flex items-center gap-1.5">
                      <span className="w-2 h-2 rounded-full" style={{ background: series.color }} />
                      {series.label}
                    </span>
                  ))}
                </div>
              </>
            )}
          </Card.Content>
        </Card>

        <Card>
          <Card.Header>
            <Card.Title style={{ letterSpacing: '-0.3px' }}>Executor Breakdown</Card.Title>
            <Card.Description className="mt-0.5">Run attempts by executor app</Card.Description>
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
            ) : executor_pie.length === 0 ? (
              <ChartEmptyState
                icon     ={Cpu}
                title    ="No executors yet"
                hint     ="Every executor app that tries to run this script shows up here."
                className="min-h-[160px]"
              />
            ) : (
              <>
                <div className="flex justify-center py-1">
                  <PieChart
                    data        ={executor_pie}
                    size        ={160}
                    geometryScrubbing
                    innerRadius ={46}
                    cornerRadius={2}
                    padAngle    ={0.02}
                  >
                    <PieCenter defaultLabel="Attempts" />
                    <PieTooltip valueLabel="Attempts" />
                  </PieChart>
                </div>
                <PieLegend items={executor_pie} />
              </>
            )}
          </Card.Content>
        </Card>

      </div>

      {/* - row 2: failure funnel + performance summary - */}
      <div className={__row_grid}>

        <Card className={__col_span2}>
          <Card.Header>
            <Card.Title style={{ letterSpacing: '-0.3px' }}>Why users fail to run</Card.Title>
            <Card.Description className="mt-0.5">Every rejection this script served in the window</Card.Description>
          </Card.Header>
          <Card.Content>
            {loading ? (
              <div className="flex flex-col gap-2">
                {[1, 2, 3, 4].map(i => <Skeleton key={i} className="h-9 rounded" />)}
              </div>
            ) : (data?.fail_codes.length ?? 0) === 0 ? (
              <ChartEmptyState
                icon     ={InfoCircle}
                title    ="No failed runs recorded"
                hint     ="Either nobody was rejected in this window, or the counters have not collected a full window yet."
                className="min-h-[200px]"
              />
            ) : (
              <Table>
                <Table.ScrollContainer>
                <Table.Content aria-label="Failure reasons">
                  <Table.Header>
                    <Table.Column id="reason" isRowHeader>Reason</Table.Column>
                    <Table.Column id="count">Count</Table.Column>
                    <Table.Column id="share">Share</Table.Column>
                  </Table.Header>
                  <Table.Body>
                    {(data?.fail_codes ?? []).map(row => (
                      <Table.Row key={row.code}>
                        <Table.Cell>
                          <div className="flex items-center gap-1.5 min-w-0">
                            <span className="text-[13px] text-foreground/85 truncate">{row.label}</span>
                            <Tooltip>
                              <Tooltip.Trigger>
                                <span className="shrink-0 cursor-help text-foreground/30">
                                  <InfoCircle size={13} color="currentColor" />
                                </span>
                              </Tooltip.Trigger>
                              <Tooltip.Content>{row.hint}</Tooltip.Content>
                            </Tooltip>
                          </div>
                        </Table.Cell>
                        <Table.Cell className="tabular-nums">{row.count.toLocaleString()}</Table.Cell>
                        <Table.Cell className="tabular-nums text-foreground/55">{row.share_pct}%</Table.Cell>
                      </Table.Row>
                    ))}
                  </Table.Body>
                </Table.Content>
                </Table.ScrollContainer>
              </Table>
            )}
          </Card.Content>
        </Card>

        <Card>
          <Card.Header>
            <Card.Title style={{ letterSpacing: '-0.3px' }}>Performance</Card.Title>
            <Card.Description className="mt-0.5">
              Before the script ran vs after
              {!loading && (perf?.samples ?? 0) > 0 && ` · ${(perf?.samples ?? 0).toLocaleString()} samples`}
            </Card.Description>
          </Card.Header>
          <Card.Content>
            {loading ? (
              <div className="flex flex-col gap-2">
                {[1, 2, 3].map(i => <Skeleton key={i} className="h-12 rounded" />)}
              </div>
            ) : (perf?.samples ?? 0) === 0 ? (
              <ChartEmptyState
                icon     ={Stopwatch}
                title    ="No performance samples yet"
                hint     ="The loader sends one performance beacon per user per day. Numbers appear once your users run the current loader build."
                className="min-h-[200px]"
              />
            ) : (
              <>
                <Table>
                  <Table.ScrollContainer>
                  <Table.Content aria-label="Performance summary">
                    <Table.Header>
                      <Table.Column id="metric" isRowHeader>Metric</Table.Column>
                      <Table.Column id="value">Value</Table.Column>
                    </Table.Header>
                    <Table.Body>
                      {perf_rows.map(row => (
                        <Table.Row key={row.id}>
                          <Table.Cell className="text-nowrap">{row.metric}</Table.Cell>
                          <Table.Cell className="text-nowrap tabular-nums">
                            <span className="flex flex-col leading-tight">
                              <span>
                                {row.chip
                                  ? <Chip color={row.chip} variant="soft" size="sm">{row.value}</Chip>
                                  : row.value
                                }
                              </span>
                              {row.detail && <span className="text-[11px] text-foreground/35">{row.detail}</span>}
                            </span>
                          </Table.Cell>
                        </Table.Row>
                      ))}
                    </Table.Body>
                  </Table.Content>
                  </Table.ScrollContainer>
                </Table>
                {perf?.fps_after == null && (
                  <p className="mt-3 px-1 text-[11px] text-foreground/30">
                    After-run FPS needs the current loader build. Re-download the loader to start collecting it.
                  </p>
                )}
              </>
            )}
          </Card.Content>
        </Card>

      </div>

      {/* - active accounts: ONLY sessions running right now, never a last-seen history list - */}
      <Card>
        <Card.Header>
          <div className="flex items-start justify-between w-full gap-3 flex-wrap">
            <div>
              <Card.Title style={{ letterSpacing: '-0.3px' }}>Active Accounts</Card.Title>
              <Card.Description className="mt-0.5">
                Running this script right now
                {accounts?.truncated && ` \u00b7 showing ${accounts.rows.length} of ${accounts.live_instances.toLocaleString()}`}
              </Card.Description>
            </div>
            {/* - no Tabs.Indicator here on purpose: that pill is a react-aria shared-element transition, - */}
            {/* - and its transition layer lands at the top of the viewport instead of tracking the tab.  - */}
            {/* - selecting is expressed with the tab's own background, which cannot be mispositioned.     - */}
            <Tabs selectedKey={account_filter} onSelectionChange={k => set_account_filter(k as account_filter)}>
              <Tabs.ListContainer>
                <Tabs.List
                  aria-label="Account filter"
                  className={cn(
                    'w-fit',
                    '*:h-6 *:w-fit *:px-3 *:text-sm *:font-normal *:rounded-full',
                    '*:transition-colors *:duration-150',
                    '*:data-[selected=true]:bg-accent *:data-[selected=true]:text-accent-foreground',
                  )}
                >
                  <Tabs.Tab id="discord">Discord</Tabs.Tab>
                  <Tabs.Tab id="roblox">Roblox</Tabs.Tab>
                </Tabs.List>
              </Tabs.ListContainer>
            </Tabs>
          </div>
        </Card.Header>
        <Card.Content>
          {loading ? (
            <div className="flex flex-col gap-2">
              {[1, 2, 3, 4, 5].map(i => <Skeleton key={i} className="h-10 rounded" />)}
            </div>
          ) : (accounts?.rows.length ?? 0) === 0 ? (
            <ChartEmptyState
              icon     ={UsersGroupTwoRounded}
              title    ="Nobody is running this script right now"
              hint     ="This table only lists live sessions, so it empties out as players stop playing."
              className="min-h-[180px]"
            />
          ) : account_filter === 'discord' ? (
            // - keyed per filter: the two views have different row ids, and without a fresh instance the - \\
            // - underlying collection rejects the swap ("Cannot change the id of an item").               - \\
            <Table key="accounts-discord">
              <Table.ScrollContainer>
              <Table.Content aria-label="Active accounts by Discord">
                <Table.Header>
                  <Table.Column id="account" isRowHeader>Discord</Table.Column>
                  <Table.Column id="instances">Instances</Table.Column>
                  <Table.Column id="executor">Executor</Table.Column>
                  <Table.Column id="uptime">Online for</Table.Column>
                  {/* - narrow, right-aligned: the menu belongs at the row's trailing edge, not floating - */}
                  {/* - in the middle of a stretched last column.                                        - */}
                  <Table.Column id="actions" className="w-12 text-end">
                    <span className="sr-only">Actions</span>
                  </Table.Column>
                </Table.Header>
                <Table.Body>
                  {discord_rows.map(row => (
                    <Table.Row key={row.row_key}>
                      <Table.Cell>
                        <div className="flex items-center gap-2.5 min-w-0">
                          <Avatar size="sm" className="size-7 rounded-full bg-overlay shrink-0">
                            <DiscordAvatarImage
                              src       ={row.discord_avatar ?? undefined}
                              discord_id={row.discord_id}
                              alt       ={row.discord_username ?? 'Discord account'}
                              className ="rounded-full"
                            />
                            <Avatar.Fallback className="rounded-full bg-transparent p-0">
                              <Skeleton className="size-full rounded-full" />
                            </Avatar.Fallback>
                          </Avatar>
                          <span className="text-[13px] text-foreground/85 truncate">
                            {row.discord_username ?? (row.discord_id ? `ID ${row.discord_id}` : 'Not linked')}
                          </span>
                        </div>
                      </Table.Cell>
                      <Table.Cell className="tabular-nums">{row.instances}</Table.Cell>
                      <Table.Cell className="text-foreground/60">{row.executor ?? '\u2014'}</Table.Cell>
                      <Table.Cell className="text-nowrap text-foreground/55">{fmt_uptime(row.started_at)}</Table.Cell>
                      <Table.Cell className="text-end">
                        <div className="flex justify-end">
                          <AccountRowActions row={row} />
                        </div>
                      </Table.Cell>
                    </Table.Row>
                  ))}
                </Table.Body>
              </Table.Content>
              </Table.ScrollContainer>
            </Table>
          ) : (
            <Table key="accounts-roblox">
              <Table.ScrollContainer>
              <Table.Content aria-label="Active accounts by Roblox">
                <Table.Header>
                  <Table.Column id="roblox" isRowHeader>Roblox</Table.Column>
                  <Table.Column id="account">Discord</Table.Column>
                  <Table.Column id="executor">Executor</Table.Column>
                  <Table.Column id="uptime">Online for</Table.Column>
                  {/* - narrow, right-aligned: the menu belongs at the row's trailing edge, not floating - */}
                  {/* - in the middle of a stretched last column.                                        - */}
                  <Table.Column id="actions" className="w-12 text-end">
                    <span className="sr-only">Actions</span>
                  </Table.Column>
                </Table.Header>
                <Table.Body>
                  {(accounts?.rows ?? []).map(row => ({ ...row, row_key: row.session_id, instances: 1 })).map(row => (
                    <Table.Row key={row.session_id}>
                      <Table.Cell>
                        <div className="flex items-center gap-2.5 min-w-0">
                          <Avatar size="sm" className="size-7 rounded-full bg-overlay shrink-0">
                            {/* - discord_id stays null here: a Roblox headshot must never trigger the - */}
                            {/* - Discord avatar refetch queue.                                        - */}
                            <DiscordAvatarImage
                              src       ={row.roblox_avatar ?? undefined}
                              discord_id={null}
                              alt       ={row.roblox_username ?? 'Roblox account'}
                              className ="rounded-full"
                            />
                            <Avatar.Fallback className="rounded-full bg-transparent p-0">
                              <Skeleton className="size-full rounded-full" />
                            </Avatar.Fallback>
                          </Avatar>
                          {/* - display name on top, @username under it; username-only when the - */}
                          {/* - account never set a display name.                                - */}
                          <span className="flex flex-col min-w-0 leading-tight">
                            <span className="text-[13px] text-foreground/85 truncate">
                              {row.roblox_display ?? row.roblox_username ?? (row.roblox_uid ? `UserId ${row.roblox_uid}` : 'Unknown')}
                            </span>
                            {row.roblox_display && row.roblox_username && (
                              <span className="text-[11px] text-foreground/35 truncate">@{row.roblox_username}</span>
                            )}
                          </span>
                        </div>
                      </Table.Cell>
                      <Table.Cell className="text-foreground/60 truncate">
                        {row.discord_username ?? (row.discord_id ? `ID ${row.discord_id}` : 'Not linked')}
                      </Table.Cell>
                      <Table.Cell className="text-foreground/60">{row.executor ?? '\u2014'}</Table.Cell>
                      <Table.Cell className="text-nowrap text-foreground/55">{fmt_uptime(row.started_at)}</Table.Cell>
                      <Table.Cell className="text-end">
                        <div className="flex justify-end">
                          <AccountRowActions row={row} />
                        </div>
                      </Table.Cell>
                    </Table.Row>
                  ))}
                </Table.Body>
              </Table.Content>
              </Table.ScrollContainer>
            </Table>
          )}
        </Card.Content>
      </Card>

      {/* - kick logs: the real Aegis kick cards this script served, one row per kick - */}
      <Card>
        <Card.Header>
          <div className="flex items-start justify-between w-full gap-3 flex-wrap">
            <div>
              <Card.Title style={{ letterSpacing: '-0.3px' }}>Top 10 kick messages</Card.Title>
              <Card.Description className="mt-0.5">
                The kicks your script showed players, ranked by how often they fired
                {kicks?.truncated && ` \u00b7 top ${kicks.rows.length}`}
              </Card.Description>
            </div>
          </div>
        </Card.Header>
        <Card.Content>
          {loading ? (
            <div className="flex flex-col gap-2">
              {[1, 2, 3, 4, 5].map(i => <Skeleton key={i} className="h-10 rounded" />)}
            </div>
          ) : (kicks?.rows.length ?? 0) === 0 ? (
            <ChartEmptyState
              icon     ={DangerTriangle}
              title    ="No kicks from your script yet"
              hint     ="These are kicks your own script issued to players — Lua Aegis auth kicks (expired key, device mismatch, tamper) are not counted here."
              className="min-h-[180px]"
            />
          ) : (
            <Table>
              <Table.ScrollContainer>
              <Table.Content aria-label="Top kick messages">
                <Table.Header>
                  <Table.Column id="place" isRowHeader>Place</Table.Column>
                  <Table.Column id="message">Message</Table.Column>
                  <Table.Column id="error">Error code</Table.Column>
                  <Table.Column id="origin">Kicked by</Table.Column>
                  <Table.Column id="total">Total</Table.Column>
                </Table.Header>
                <Table.Body>
                  {(kicks?.rows ?? []).map((row, i) => (
                    <Table.Row key={`${i}-${row.place_id ?? 'x'}-${row.message}`}>
                      <Table.Cell>
                        <div className="flex items-center gap-2.5 min-w-0">
                          {/* - Roblox experience icon, served through next/image (same-origin /_next/image, - */}
                          {/* - so **.rbxcdn.com is CSP-safe and cached) with a gamepad glyph fallback.       - */}
                          <div className="relative size-7 rounded-lg overflow-hidden bg-overlay shrink-0 flex items-center justify-center">
                            {row.place_icon ? (
                              <Image
                                src   ={row.place_icon}
                                alt   ={row.place_name}
                                width ={28}
                                height={28}
                                className="object-cover w-full h-full"
                              />
                            ) : (
                              <Gamepad size={15} color="currentColor" className="text-foreground/40" />
                            )}
                          </div>
                          {/* - place name on top, its PlaceId under it. - */}
                          <span className="flex flex-col min-w-0 leading-tight">
                            <span className="text-[13px] text-foreground/85 truncate">{row.place_name}</span>
                            <span className="text-[11px] text-foreground/35 truncate tabular-nums">
                              {row.place_id != null ? `ID ${row.place_id}` : 'ID unknown'}
                            </span>
                          </span>
                        </div>
                      </Table.Cell>
                      <Table.Cell className="text-foreground/85">
                        <span className="line-clamp-2">{row.message}</span>
                      </Table.Cell>
                      <Table.Cell>
                        <span className="font-mono text-[12px] text-foreground/60">{row.error_code ?? '\u2014'}</span>
                      </Table.Cell>
                      <Table.Cell>
                        <Chip
                          color  ={row.kicked_by === 'server' ? 'accent' : 'default'}
                          variant="soft"
                          size   ="sm"
                        >
                          {row.kicked_by === 'server' ? 'Server' : 'Client'}
                        </Chip>
                      </Table.Cell>
                      <Table.Cell className="tabular-nums text-foreground/60">{row.total.toLocaleString()}</Table.Cell>
                    </Table.Row>
                  ))}
                </Table.Body>
              </Table.Content>
              </Table.ScrollContainer>
            </Table>
          )}
        </Card.Content>
      </Card>

      {/* - row 3: per-executor performance, full width - */}
      {!loading && (perf?.samples ?? 0) > 0 && (
        <>
          <Card>
            <Card.Header>
              <Card.Title style={{ letterSpacing: '-0.3px' }}>Performance by executor</Card.Title>
              <Card.Description className="mt-0.5">Median script startup and FPS per executor app</Card.Description>
            </Card.Header>
            <Card.Content>
              <Table>
                <Table.ScrollContainer>
                <Table.Content aria-label="Performance by executor">
                  <Table.Header>
                    <Table.Column id="executor" isRowHeader>Executor</Table.Column>
                    <Table.Column id="script">Script</Table.Column>
                    <Table.Column id="fps_before">FPS before</Table.Column>
                    <Table.Column id="fps_after">FPS after</Table.Column>
                  </Table.Header>
                  <Table.Body>
                    {(perf?.by_executor ?? []).map(row => (
                      <Table.Row key={row.executor}>
                        <Table.Cell>
                          <div className="flex items-center gap-1.5 min-w-0">
                            <span className="text-[13px] text-foreground/85 truncate">{row.executor}</span>
                            <span className="text-[11px] text-foreground/30 tabular-nums shrink-0">({row.samples})</span>
                          </div>
                        </Table.Cell>
                        <Table.Cell className="tabular-nums">{fmt_seconds(row.script_p50)}</Table.Cell>
                        <Table.Cell className="tabular-nums">{fmt_fps(row.fps_before_avg)}</Table.Cell>
                        <Table.Cell className="tabular-nums">{fmt_fps(row.fps_after_avg)}</Table.Cell>
                      </Table.Row>
                    ))}
                  </Table.Body>
                </Table.Content>
                </Table.ScrollContainer>
              </Table>
            </Card.Content>
          </Card>
        </>
      )}

      {!loading && (perf?.samples ?? 0) === 0 && (data?.fail_codes.length ?? 0) === 0 && (
        <div className="flex items-start gap-2 px-1">
          <DangerTriangle size={13} color="currentColor" weight="Bold" className="text-warning/60 shrink-0 mt-0.5" />
          <p className="text-[11px] text-foreground/35 leading-relaxed">
            Failure and performance counters start from the moment this build shipped, so a brand-new window looks empty even for a busy script.
          </p>
        </div>
      )}

    </div>
  )

}
