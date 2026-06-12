'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import dynamic                          from 'next/dynamic'
import {
  Area, AreaChart, CartesianGrid,
  ResponsiveContainer, Tooltip, XAxis,
}                                       from 'recharts'
import { ChartContainer, type ChartConfig } from '@/components/ui/chart'
import { Card }                         from '@hui-component/card'
import { Chip }                         from '@hui-component/chip'
import { Button }                       from '@hui-component/button'
import { Tabs }                         from '@hui-component/tabs'
import { Table }                        from '@hui-component/table'
import { InputGroup }                   from '@hui-component/input'
import { Tooltip as UITooltip }         from '@hui-component/tooltip'
import { ScrollShadow }                 from '@hui-component/scroll-shadow'
import { ProgressBar }                  from '@hui-component/progress'
import { AppModal, useOverlayState }     from '@hui-component/modal'
import {
  Pulse2, CpuBolt, ServerSquare, Bolt, Global,
  Magnifer, TrashBinMinimalistic, AltArrowDown,
  DangerTriangle, Command,
}                                       from '@solar-icons/react'
import { cn }                           from '@/lib/utils'
import { RegionMap }                    from '@/app/(dashboard)/rewards/elements/region_map'

// - operator System tab. live runtime health of THIS Next process: RAM/CPU/RPS/connections/uptime  - \\
// - + per-node reachability + Redis/DB status + full Next console stream. live update lewat WS        - \\
// - /ws/system (metrics tiap ~2s + console live), dengan REST /api/v3/system/stats buat initial-load  - \\
// - + poll lambat (nodes/redis/db) + fallback kalau WS putus. operator-gated server-side (403).       - \\

interface metric_sample {
  ts         : number
  rss_mb     : number
  heap_mb    : number
  ext_mb     : number
  cpu_pct    : number
  sys_cpu_pct: number
  rps        : number
  ws_conns   : number
}

interface system_live {
  rss_mb      : number
  heap_mb     : number
  ext_mb      : number
  cpu_pct     : number
  sys_cpu_pct : number
  rps         : number
  ws_conns    : number
  uptime_s    : number
  pid         : number
  node_version: string
  cores       : number
  loadavg     : number[]
  sys_total_mb: number
  sys_free_mb : number
}

interface node_metrics {
  region      : string
  loadavg     : number[]
  cores       : number
  mem_total_mb: number
  mem_used_mb : number
  mem_pct     : number
  cpu_pct      : number
  rps          : number
  conns_active : number
  uptime_s     : number
  loader_avg_ms?: number
  loader_samples?: number
  auth?: {
    init_ms : number; init_n : number
    start_ms: number; start_n: number
    pl_ms   : number; pl_n   : number
    hb_ms   : number; hb_n   : number
  }
}

interface node_status {
  url       : string
  region    : string
  ok        : boolean
  latency_ms: number
  isdown    : boolean
  message   : string
  metrics  ?: node_metrics | null
}

interface redis_status {
  enabled         : boolean
  status          : string
  latency_ms      : number
  used_memory_mb ?: number
  max_memory_mb  ?: number
  keys           ?: number
  eviction_policy?: string
  aof_enabled    ?: boolean
}
interface db_status    { ok: boolean; latency_ms: number }

interface console_line {
  ts   : number
  level: 'log' | 'warn' | 'error'
  text : string
}

// - console_line + client-only fields: __k = stable React key, __fresh = streamed (animate in) vs - \\
// - bulk snapshot/REST load (no animation, avoids a flash on connect).                              - \\
type tagged_line = console_line & { __k: number; __fresh: boolean; __segs: ansi_seg[] }

interface http_top_path    { path: string; count: number; err: number; avg_ms: number }
interface http_status_stat { code: number; count: number }
interface http_region_count{ region: string; count: number; reqs: number }
interface http_method_stat { method: string; count: number }
interface http_ua_stat     { ua: string; count: number }
interface http_api_key_stat{ key: string; owner: string | null; count: number }
interface http_snapshot {
  total       : number
  errors      : number
  since       : number
  top_paths   : http_top_path[]
  statuses    : http_status_stat[]
  regions     : http_region_count[]
  methods     : http_method_stat[]
  top_uas     : http_ua_stat[]
  top_api_keys: http_api_key_stat[]
}

interface stats_payload {
  live    : system_live
  history : metric_sample[]
  console : console_line[]
  nodes   : node_status[]
  redis   : redis_status
  db      : db_status
  requests: http_snapshot
}

const __POLL_MS      = 10_000          // - slow REST poll: nodes/redis/db refresh + WS-down fallback - \\
const __HISTORY_CAP  = 120             // - client metric history ring (mirror server)                - \\
const __CONSOLE_CAP  = 2000            // - client console ring                                        - \\
const __CONSOLE_VIEW = 800             // - max lines rendered at once (perf)                          - \\

// - accent colors per metric (match dark-theme palette). - \\
const __C_RAM = '#3b82f6'
const __C_CPU = '#8b5cf6'
const __C_RPS = '#10b981'
const __C_WS  = '#f59e0b'

/**
 * @description format a duration in seconds to a compact "3d 4h" / "12m 30s" string.
 * @param {number} s
 * @returns {string}
 */
function fmt_uptime(s: number): string {

  if (!Number.isFinite(s) || s < 0) return '—'
  const __d   = Math.floor(s / 86400)
  const __h   = Math.floor((s % 86400) / 3600)
  const __m   = Math.floor((s % 3600) / 60)
  const __sec = Math.floor(s % 60)
  if (__d > 0) return `${__d}d ${__h}h`
  if (__h > 0) return `${__h}h ${__m}m`
  if (__m > 0) return `${__m}m ${__sec}s`
  return `${__sec}s`

}

// - AWS free-tier credit buat relay fleet (sg2/us1/eu1) abis 6 bulan dari pembuatan instance. - \\
// - lewat tanggal ini tanpa upgrade ke paid → instance relay mati otomatis.                     - \\
const __RELAY_CREDIT_EXPIRES_ISO = '2026-12-11'

/**
 * @description format MB jadi "X.X GB" kalau >= 1024, else "X MB". buat free-RAM display.
 * @param {number} mb
 * @returns {string}
 */
function fmt_mem(mb: number): string {

  if (!Number.isFinite(mb)) return '—'
  return mb >= 1024 ? `${(mb / 1024).toFixed(1)} GB` : `${Math.round(mb)} MB`

}

/**
 * @description wall-clock HH:MM:SS.mmm for console line timestamps.
 * @param {number} ms
 * @returns {string}
 */
function fmt_clock(ms: number): string {

  try {
    const __d = new Date(ms)
    return `${__d.toLocaleTimeString('en-GB', { hour12: false })}.${String(__d.getMilliseconds()).padStart(3, '0')}`
  } catch {
    return ''
  }

}

/**
 * @description compact day-month + 24h clock for chart tooltips, e.g. "4 Jun 10:02:29".
 * @param {number} ms
 * @returns {string}
 */
function fmt_chart_ts(ms: number): string {

  try {
    const __d = new Date(ms)
    return `${__d.getDate()} ${__d.toLocaleString('en-US', { month: 'short' })} ${__d.toLocaleTimeString('en-GB', { hour12: false })}`
  } catch {
    return ''
  }

}

/**
 * @description compact number: 1234 → "1.2k", 1_200_000 → "1.2M". null/NaN → "—".
 * @param {number | null | undefined} n
 * @returns {string}
 */
function fmt_num(n: number | null | undefined): string {

  if (n == null || !Number.isFinite(n)) return '—'
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`
  if (n >= 1_000)     return `${(n / 1_000).toFixed(1)}k`
  return String(n)

}

/**
 * @description color a status code by class: 2xx blue, 3xx amber, 4xx pink, 5xx violet.
 * @param {number} code
 * @returns {string}
 */
function status_color(code: number): string {

  if (code >= 500) return '#a78bfa'
  if (code >= 400) return '#f472b6'
  if (code >= 300) return '#fbbf24'
  return '#3b82f6'

}

// - summary tile for the Requests tab — mirrors the metrics StatCard (icon + label + ANIMATED   - \\
// - rolling value + unit + sub) but WITHOUT the sparkline footer. tone colors the value.          - \\
function ReqStat({ icon, label, value, unit, decimals, sub, tone }: {
  icon     : React.ReactNode
  label    : string
  value    : number | null
  unit    ?: string
  decimals?: number
  sub     ?: string
  tone    ?: 'ok' | 'bad' | 'warn'
}) {

  const __c = tone === 'bad' ? 'text-rose-400' : tone === 'warn' ? 'text-amber-300' : 'text-foreground'

  return (
    <Card className="relative overflow-hidden">
      <Card.Content className="p-0">
        <div className="flex flex-col gap-1 px-3.5 pt-3 pb-3">
          <span className="flex items-center gap-1.5 text-[12px] text-foreground/40 min-w-0">
            {icon}<span className="truncate">{label}</span>
          </span>
          <div className="flex items-baseline justify-between gap-2">
            <span className="flex items-baseline gap-1 whitespace-nowrap">
              <AnimatedNumber value={value} decimals={decimals} className={cn('text-[1.7rem] font-medium tracking-tight tabular-nums', __c)} />
              {unit && <span className="text-[13px] text-foreground/40">{unit}</span>}
            </span>
            {sub && <span className="shrink-0 text-[11px] text-foreground/40 tabular-nums">{sub}</span>}
          </div>
        </div>
      </Card.Content>
    </Card>
  )

}

// - labelled proportional bar (status codes + method mix). width = count / max. - \\
function BarRow({ label, count, max, color }: {
  label: React.ReactNode
  count: number
  max  : number
  color: string
}) {

  const __pct = max > 0 ? Math.max(3, Math.round((count / max) * 100)) : 0

  return (
    <div className="flex items-center gap-3">
      <div className="w-12 shrink-0 text-[12px] text-foreground/70">{label}</div>
      <div className="flex-1 h-2 rounded-full bg-white/[0.05] overflow-hidden">
        <div className="h-full rounded-full" style={{ width: `${__pct}%`, background: color }} />
      </div>
      <span className="w-12 shrink-0 text-right text-[12px] tabular-nums text-foreground/55">{fmt_num(count)}</span>
    </div>
  )

}

// - ANSI SGR → hex. console capture keeps raw escapes (e.g. \x1b[36m[browser]\x1b[39m); we parse  - \\
// - them into colored segments so the viewer shows real colors instead of the literal [36m text.   - \\
const __ANSI_FG: Record<number, string> = {
  30: '#9ca3af', 31: '#f87171', 32: '#4ade80', 33: '#fbbf24',
  34: '#60a5fa', 35: '#c084fc', 36: '#22d3ee', 37: '#e5e7eb',
  90: '#9ca3af', 91: '#fca5a5', 92: '#86efac', 93: '#fde047',
  94: '#93c5fd', 95: '#d8b4fe', 96: '#67e8f9', 97: '#f9fafb',
}

interface ansi_seg { text: string; color?: string; bold?: boolean }

/**
 * @description split a string with ANSI SGR escapes into colored segments. 0/39 reset the color,
 *   1/22 toggle bold, 30-37/90-97 set a foreground; unknown codes are ignored. escape sequences
 *   themselves are stripped from the output text.
 * @param {string} text
 * @returns {ansi_seg[]}
 */
function parse_ansi(text: string): ansi_seg[] {

  const __re   = /\x1b\[([0-9;]*)m/g
  const __segs : ansi_seg[] = []
  let   __last = 0
  let   __color: string | undefined
  let   __bold = false
  let   __m: RegExpExecArray | null

  while ((__m = __re.exec(text)) !== null) {
    if (__m.index > __last) __segs.push({ text: text.slice(__last, __m.index), color: __color, bold: __bold })
    const __codes = __m[1].length ? __m[1].split(';').map(Number) : [0]
    for (const __c of __codes) {
      if (__c === 0)           { __color = undefined; __bold = false }
      else if (__c === 1)      __bold  = true
      else if (__c === 22)     __bold  = false
      else if (__c === 39)     __color = undefined
      else if (__ANSI_FG[__c]) __color = __ANSI_FG[__c]
    }
    __last = __re.lastIndex
  }
  if (__last < text.length) __segs.push({ text: text.slice(__last), color: __color, bold: __bold })
  return __segs.length > 0 ? __segs : [{ text }]

}

// - mini sparkline buat stat card — mirror the Overview dashboard look: layered gradient fill,    - \\
// - rounded 1.75 stroke @60% opacity, and an edge-fade mask so the trend dissolves into the card.  - \\
function Sparkline({ data, field, color }: { data: metric_sample[]; field: keyof metric_sample; color: string }) {

  return (
    <div
      className="h-12 w-full opacity-60"
      style={{
        maskImage      : 'linear-gradient(90deg, transparent 0%, black 12%, black 88%, transparent 100%)',
        WebkitMaskImage: 'linear-gradient(90deg, transparent 0%, black 12%, black 88%, transparent 100%)',
      }}
    >
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={data} margin={{ top: 3, right: 0, bottom: 0, left: 0 }}>
          <defs>
            <linearGradient id={`sg_${String(field)}`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%"   stopColor={color} stopOpacity={0.55} />
              <stop offset="50%"  stopColor={color} stopOpacity={0.18} />
              <stop offset="100%" stopColor={color} stopOpacity={0}    />
            </linearGradient>
          </defs>
          <Area
            type="monotone" dataKey={String(field)} stroke={color} strokeWidth={1.75}
            strokeLinecap="round" strokeLinejoin="round"
            fill={`url(#sg_${String(field)})`} isAnimationActive={false} dot={false}
          />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  )

}

// - rolling-digit number (transitions.dev "number pop-in"). cuma digit yang BERUBAH yang re-enter - \\
// - (key per posisi+char → remount → @keyframes jalan); digit yang sama diem di tempat. arah        - \\
// - --digit-dir-y di-set inline per nilai: naik → -1 (jatuh ke bawah), turun → +1 (naik ke atas).   - \\
function AnimatedNumber({ value, decimals = 0, className }: {
  value    : number | null
  decimals?: number
  className?: string
}) {

  const __prev = useRef<number | null>(value)
  const __dir  = value !== null && __prev.current !== null && value < __prev.current ? 1 : -1
  useEffect(() => { __prev.current = value })

  if (value === null || !Number.isFinite(value)) {
    return <span className={className}>—</span>
  }

  const __chars = value.toFixed(decimals).split('')

  return (
    <span
      className={cn('t-digit-group is-animating', className)}
      style={{ ['--digit-dir-y' as string]: __dir } as React.CSSProperties}
    >
      {__chars.map((ch, i) => (
        <span
          key         ={`${i}-${ch}`}
          className   ="t-digit"
          data-stagger={i === __chars.length - 2 ? '1' : i === __chars.length - 1 ? '2' : undefined}
        >
          {ch}
        </span>
      ))}
    </span>
  )

}

// - one stat tile: label, big ANIMATED value + unit (never wraps), optional sub, sparkline footer.  - \\
// - optional `tip` wraps the whole card in a HeroUI tooltip explaining the metric.                    - \\
function StatCard({ icon, label, value, unit, decimals, sub, tip, data, field, color }: {
  icon     : React.ReactNode
  label    : string
  value    : number | null
  unit    ?: string
  decimals?: number
  sub     ?: string
  tip     ?: string
  data     : metric_sample[]
  field    : keyof metric_sample
  color    : string
}) {

  const __card = (
    <Card className="relative overflow-hidden">
      <Card.Content className="p-0">
        <div className="flex flex-col gap-1.5 px-3.5 pt-3 pb-2" title={tip}>
          <span className="flex items-center gap-1.5 text-[12px] text-foreground/40 min-w-0">
            {icon}<span className="truncate">{label}</span>
          </span>
          <div className="flex items-baseline justify-between gap-2">
            <span className="flex items-baseline gap-1 whitespace-nowrap">
              <AnimatedNumber
                value    ={value} decimals={decimals}
                className="text-[2rem] font-medium tracking-tight leading-none text-foreground tabular-nums"
              />
              {unit && <span className="text-[13px] text-foreground/40">{unit}</span>}
            </span>
            {sub && <span className="shrink-0 text-[11px] text-foreground/40 tabular-nums">{sub}</span>}
          </div>
        </div>
        <Sparkline data={data} field={field} color={color} />
      </Card.Content>
    </Card>
  )

  return __card

}

// - custom recharts tooltip rendered through the heroui `.tooltip` base (var(--overlay) bg, - \\
// - --radius*1.5 corners, --shadow-overlay) so the chart hover matches @hui-component/tooltip. - \\
// - recharts injects active/payload/label; we draw the hovered timestamp + a color-dot row     - \\
// - per series. break-normal overrides heroui's break-all so numbers don't wrap mid-digit.      - \\
interface chart_tooltip_entry {
  name   : string
  value  : number
  color  : string
  dataKey: string | number
}

function ChartTooltip({ active, payload, label }: {
  active ?: boolean
  payload?: chart_tooltip_entry[]
  label  ?: string | number
}) {

  if (!active || !payload || payload.length === 0) return null

  return (
    <div className="tooltip min-w-[8rem] break-normal">
      <p className="mb-1 text-foreground/45 tabular-nums">{fmt_chart_ts(Number(label))}</p>
      <div className="flex flex-col gap-1">
        {payload.map(p => (
          <div key={String(p.dataKey)} className="flex items-center gap-2 whitespace-nowrap">
            <span className="size-2 shrink-0 rounded-full" style={{ background: p.color }} />
            <span className="text-foreground/55">{p.name}</span>
            <span className="ml-auto font-medium text-foreground tabular-nums">{p.value}</span>
          </div>
        ))}
      </div>
    </div>
  )

}

// - area trend, dashboard/overview style: ChartContainer wrapper + subtle grid, hidden Y-axis    - \\
// - (pushed off via left margin), softer gradient fill, heroui-styled hover tooltip. 1+ series.   - \\
function TrendChart({ data, series }: {
  data  : metric_sample[]
  series: { field: keyof metric_sample; color: string; label: string }[]
}) {

  const __config = Object.fromEntries(
    series.map(s => [String(s.field), { label: s.label, color: s.color }]),
  ) as ChartConfig

  return (
    <ChartContainer config={__config} className="h-[230px] w-full">
      <AreaChart data={data} margin={{ left: -20, right: 6, top: 8, bottom: 0 }}>
        <defs>
          {series.map(s => (
            <linearGradient key={String(s.field)} id={`tg_${String(s.field)}`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="5%"  stopColor={s.color} stopOpacity={0.35} />
              <stop offset="95%" stopColor={s.color} stopOpacity={0.02} />
            </linearGradient>
          ))}
        </defs>
        <CartesianGrid vertical={false} stroke="rgba(255,255,255,0.04)" />
        <XAxis
          dataKey      ="ts"
          tickLine     ={false}
          axisLine     ={false}
          tickMargin   ={8}
          minTickGap   ={40}
          tickFormatter={(t) => new Date(Number(t)).toLocaleTimeString('en-GB', { hour12: false }).slice(0, 5)}
          tick         ={{ fill: 'rgba(255,255,255,0.18)', fontSize: 11 }}
        />
        <Tooltip content={<ChartTooltip />} cursor={{ stroke: 'rgba(255,255,255,0.14)', strokeWidth: 1 }} />
        {series.map(s => (
          <Area
            key              ={String(s.field)}
            type             ="monotone"
            dataKey          ={String(s.field)}
            name             ={s.label}
            stroke           ={s.color}
            strokeWidth      ={1.75}
            fill             ={`url(#tg_${String(s.field)})`}
            isAnimationActive={false}
            dot              ={false}
          />
        ))}
      </AreaChart>
    </ChartContainer>
  )

}

// - section heading: icon + title (mirrors the exec-logs operator page). - \\
function SectionHeader({ icon, title, right }: { icon: React.ReactNode; title: string; right?: React.ReactNode }) {

  return (
    <div className="flex items-center gap-2.5">
      {icon}
      <span className="text-base font-medium text-white/80" style={{ letterSpacing: '-0.3px' }}>{title}</span>
      {right && <span className="ml-auto">{right}</span>}
    </div>
  )

}

// - satu baris region (origin/SG dari live, relay us/eu dari /node-metrics). - \\
interface region_view {
  key      : string
  name     : string
  host     : string
  online   : boolean
  cpu      : number
  loadavg  : number[]
  cores    : number
  mem_used : number
  mem_total: number
  rps      : number
  conns    : number
  conns_lbl: string
  uptime   : number
  latency  : number | null
  loader_ms: number | null
  loader_n : number
  auth     : Array<{ label: string; ms: number; n: number }> | null
}

const __bar_track = '[&_[data-slot=track]]:h-1.5 [&_[data-slot=track]]:rounded-full [&_[data-slot=track]]:bg-white/[0.06] [&_[data-slot=fill]]:rounded-full'
const __bar_fill  = (v: number) => v >= 85
  ? '[&_[data-slot=fill]]:bg-rose-500/80'
  : v >= 60 ? '[&_[data-slot=fill]]:bg-amber-500/80' : '[&_[data-slot=fill]]:bg-emerald-500/70'

function StatBar({ label, value, detail }: { label: string; value: number; detail: string }) {

  return (
    <div>
      <div className="flex justify-between text-[12px] text-foreground/50"><span>{label}</span><span className="tabular-nums text-foreground/70">{detail}</span></div>
      <ProgressBar value={value} minValue={0} maxValue={100} aria-label={label} className={cn('mt-1.5', __bar_track, __bar_fill(value))}>
        <ProgressBar.Track><ProgressBar.Fill /></ProgressBar.Track>
      </ProgressBar>
    </div>
  )

}

// - detail modal per-region (dibuka dari row table). centered, dismissable. - \\
function RegionDetailModal({ state, r }: { state: ReturnType<typeof useOverlayState>; r: region_view | null }) {

  const __mem_pct = r && r.mem_total > 0 ? Math.round((r.mem_used / r.mem_total) * 100) : 0

  return (
    <AppModal
      state       ={state}
      size        ="sm"
      inline_header
      icon        ={<span className={cn('size-2.5 rounded-full', r?.online ? 'bg-emerald-400' : 'bg-rose-400')} />}
      title       ={r?.name ?? 'Region'}
      description ={r?.host}
    >
      {r && (
        <div className="space-y-4">
          <div className="space-y-3">
            <StatBar label="CPU"    value={r.cpu}     detail={`${r.cpu}%`} />
            <StatBar label="Memory" value={__mem_pct} detail={`${r.mem_used} / ${r.mem_total} MB · ${__mem_pct}%`} />
          </div>

          <div className="grid grid-cols-3 gap-px overflow-hidden rounded-xl bg-white/[0.04] text-center">
            {[
              { v: String(r.rps),                lbl: 'req/s' },
              { v: String(r.conns),              lbl: r.conns_lbl },
              { v: r.loadavg[0]?.toFixed(2) ?? '0', lbl: `load · ${r.cores}c` },
            ].map(s => (
              <div key={s.lbl} className="bg-[#0d0d0f] py-3">
                <div className="text-[18px] font-semibold tabular-nums text-white/90">{s.v}</div>
                <div className="text-[11px] text-foreground/45">{s.lbl}</div>
              </div>
            ))}
          </div>

          {r.auth && (
            <div className="space-y-2">
              <div className="text-[11px] font-medium text-foreground/45">Auth latency · region edge</div>
              <div className="grid grid-cols-2 gap-px overflow-hidden rounded-xl bg-white/[0.04]">
                {r.auth.map(a => (
                  <div key={a.label} className="bg-[#0d0d0f] px-3 py-2.5">
                    <div className="text-[11px] text-foreground/45">{a.label}</div>
                    <div className="text-[15px] font-semibold tabular-nums text-white/90">
                      {a.n > 0 ? `${a.ms} ms` : '—'}
                    </div>
                    <div className="text-[10px] tabular-nums text-foreground/35">
                      {a.n > 0 ? `${a.n} req` : 'no traffic'}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          <dl className="space-y-1.5 text-[12px]">
            {[
              ['Load avg',     r.loadavg.map(l => l.toFixed(2)).join('  ·  ')],
              ['Loader serve', r.loader_ms !== null ? `${r.loader_ms} ms avg · ${r.loader_n} req` : '— (served via CF/origin)'],
              ['Cores',        String(r.cores)],
              ['Uptime',       fmt_uptime(r.uptime)],
              ['Status',       r.online ? 'Online' : 'Offline'],
              ...(r.latency !== null ? [['Round-trip', `${r.latency} ms`]] : []),
            ].map(([k, v]) => (
              <div key={k} className="flex justify-between border-b border-white/[0.04] pb-1.5 last:border-0">
                <dt className="text-foreground/45">{k}</dt><dd className="tabular-nums text-foreground/80">{v}</dd>
              </div>
            ))}
          </dl>
        </div>
      )}
    </AppModal>
  )

}

// - globe pemanis tab Nodes — lazy + ssr:false biar three.js (~600KB) gak ke-load di tab lain - \\
// - dan gak jalan di server (WebGL client-only). skeleton statik selama chunk-nya ke-fetch.    - \\
const SystemGlobe = dynamic(() => import('./_globe/system_globe'), {
  ssr    : false,
  loading: () => <div className="absolute inset-0 grid place-items-center text-[13px] text-foreground/30">Loading globe…</div>,
})

export default function SystemPage() {

  const [live,      set_live]      = useState<system_live | null>(null)
  const [history,   set_history]   = useState<metric_sample[]>([])
  const [nodes,     set_nodes]     = useState<node_status[]>([])
  const region_modal               = useOverlayState()
  const [sel_region, set_sel_region] = useState<region_view | null>(null)
  const [redis,     set_redis]     = useState<redis_status | null>(null)
  const [db,        set_db]        = useState<db_status | null>(null)
  const [requests,  set_requests]  = useState<http_snapshot | null>(null)
  const [lines,     set_lines]     = useState<tagged_line[]>([])
  const [forbidden, set_forbidden] = useState(false)
  const [error,     set_error]     = useState<string | null>(null)
  const [tab,       set_tab]       = useState<'metrics' | 'requests' | 'nodes' | 'console'>('metrics')

  // - console viewer ui state - \\
  const [search,  set_search]  = useState('')
  const [level,   set_level]   = useState<'all' | 'log' | 'warn' | 'error'>('all')
  const [unseen,  set_unseen]  = useState(0)       // - new lines since the user was last at the bottom - \\

  const __ws_open_ref = useRef(false)
  const __scroll_ref  = useRef<HTMLDivElement | null>(null)
  const __seq         = useRef(0)                  // - monotonic key source for console lines - \\
  const __pinned      = useRef(false)              // - is the viewport pinned to the bottom? default OFF - \\

  // - baris region: origin/SG dari `live`, relay (us/eu) dari /node-metrics. dipakai tabel + globe. - \\
  const regions = useMemo<region_view[]>(() => {

    const out: region_view[] = []
    if (live) out.push({
      key: 'origin', name: 'Singapore', host: 'origin', online: true,
      cpu: live.cpu_pct, loadavg: live.loadavg ?? [0, 0, 0], cores: live.cores,
      mem_used: Math.round(live.sys_total_mb - live.sys_free_mb), mem_total: Math.round(live.sys_total_mb),
      rps: live.rps, conns: live.ws_conns, conns_lbl: 'WS conns', uptime: live.uptime_s, latency: null,
      loader_ms: null, loader_n: 0, auth: null,
    })
    for (const n of nodes) {
      if (!n.metrics) continue
      const m = n.metrics
      out.push({
        key: n.url, name: n.region, host: n.url.replace(/^https?:\/\//, ''), online: n.ok && !n.isdown,
        cpu: m.cpu_pct, loadavg: m.loadavg ?? [0, 0, 0], cores: m.cores,
        mem_used: m.mem_used_mb, mem_total: m.mem_total_mb,
        rps: m.rps, conns: m.conns_active, conns_lbl: 'conns', uptime: m.uptime_s, latency: n.latency_ms,
        loader_ms: (m.loader_samples ?? 0) > 0 ? (m.loader_avg_ms ?? null) : null, loader_n: m.loader_samples ?? 0,
        auth: m.auth ? [
          { label: 'Init',      ms: m.auth.init_ms,  n: m.auth.init_n },
          { label: 'Start',     ms: m.auth.start_ms, n: m.auth.start_n },
          { label: 'Preload',   ms: m.auth.pl_ms,    n: m.auth.pl_n },
          { label: 'Heartbeat', ms: m.auth.hb_ms,    n: m.auth.hb_n },
        ] : null,
      })
    }

    return out

  }, [live, nodes])

  // - REST snapshot. always refreshes nodes/redis/db/live + history; console only when WS is down - \\
  // - (WS owns the live console stream otherwise). 403 → operator-only forbidden screen.           - \\
  const load = useCallback(async () => {

    try {
      const res = await fetch('/api/v3/system/stats', { credentials: 'include', cache: 'no-store' })
      if (res.status === 403) { set_forbidden(true); return }
      const json = await res.json() as { success?: boolean; data?: stats_payload; error?: string }
      if (!res.ok || !json.success || !json.data) { set_error(json.error ?? 'Failed to load'); return }

      const __d = json.data
      set_live(__d.live)
      set_history(__d.history.slice(-__HISTORY_CAP))
      set_nodes(__d.nodes)
      set_redis(__d.redis)
      set_db(__d.db)
      set_requests(__d.requests)
      if (!__ws_open_ref.current) {
        set_lines(__d.console.slice(-__CONSOLE_CAP).map(l => ({ ...l, __k: ++__seq.current, __fresh: false, __segs: parse_ansi(l.text) })))
      }
      set_error(null)
    } catch {
      set_error('Network error')
    }

  }, [])

  const push_sample = useCallback((s: metric_sample) => {

    set_history(prev => [...prev, s].slice(-__HISTORY_CAP))
    set_live(prev => prev
      ? { ...prev, rss_mb: s.rss_mb, heap_mb: s.heap_mb, ext_mb: s.ext_mb, cpu_pct: s.cpu_pct, sys_cpu_pct: s.sys_cpu_pct, rps: s.rps, ws_conns: s.ws_conns }
      : prev)

  }, [])

  const push_lines = useCallback((batch: console_line[]) => {

    if (batch.length === 0) return
    const __tagged = batch.map(l => ({ ...l, __k: ++__seq.current, __fresh: true, __segs: parse_ansi(l.text) }))
    set_lines(prev => [...prev, ...__tagged].slice(-__CONSOLE_CAP))
    // - auto-scroll OFF by default: only follow when pinned to the bottom, else count toward the pill. - \\
    if (!__pinned.current) set_unseen(u => u + __tagged.length)

  }, [])

  // - initial load + WS connect + slow poll. mirror of the exec-logs page (WS primary, poll fallback) - \\
  // - except the poll never stops here — it keeps nodes/redis/db fresh even while the WS is live.      - \\
  useEffect(() => {

    void load()

    let __ws: WebSocket | null = null
    try {
      const __proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:'
      __ws = new WebSocket(`${__proto}//${window.location.host}/ws/system`)
      __ws.onmessage = ev => {
        try {
          const __msg = JSON.parse(ev.data as string) as {
            type   ?: string
            sample ?: metric_sample
            history?: metric_sample[]
            console?: console_line[]
            lines  ?: console_line[]
          }
          if (__msg.type === 'snapshot') {
            if (__msg.history) set_history(__msg.history.slice(-__HISTORY_CAP))
            if (__msg.console) {
              set_lines(__msg.console.slice(-__CONSOLE_CAP).map(l => ({ ...l, __k: ++__seq.current, __fresh: false, __segs: parse_ansi(l.text) })))
              set_unseen(0)
            }
          }
          if (__msg.type === 'metrics' && __msg.sample) push_sample(__msg.sample)
          if (__msg.type === 'console' && __msg.lines)  push_lines(__msg.lines)
        } catch { /* drop malformed frame */ }
      }
      __ws.onopen  = () => { __ws_open_ref.current = true  }
      __ws.onclose = () => { __ws_open_ref.current = false }
      __ws.onerror = () => { try { __ws?.close() } catch { /* */ } }
    } catch {
      __ws_open_ref.current = false
    }

    const __poll = setInterval(() => void load(), __POLL_MS)

    return () => {
      clearInterval(__poll)
      __ws_open_ref.current = false
      try { __ws?.close() } catch { /* */ }
    }

  }, [load, push_sample, push_lines])

  // - filtered console view (search + level), capped to the last N for render perf. - \\
  const __view_lines = useMemo(() => {

    const __q = search.trim().toLowerCase()
    let __arr = lines
    if (level !== 'all') __arr = __arr.filter(l => l.level === level)
    if (__q)             __arr = __arr.filter(l => l.text.toLowerCase().includes(__q))
    return __arr.length > __CONSOLE_VIEW ? __arr.slice(__arr.length - __CONSOLE_VIEW) : __arr

  }, [lines, search, level])

  // - track whether the viewport is pinned to the bottom; reaching it clears the unseen counter. - \\
  const recompute_scroll = useCallback(() => {

    const __el = __scroll_ref.current
    if (!__el) return
    const __at = __el.scrollHeight - __el.scrollTop - __el.clientHeight <= 16
    __pinned.current = __at
    if (__at) set_unseen(0)

  }, [])

  // - follow the bottom ONLY while pinned (default OFF), then refresh pin + scroll-shadow state. - \\
  useEffect(() => {

    const __el = __scroll_ref.current
    if (!__el) return
    if (__pinned.current) __el.scrollTop = __el.scrollHeight
    recompute_scroll()

  }, [__view_lines, recompute_scroll])

  // - smooth-scroll to the newest line + re-pin (used by the "new logs" pill + manual jump). - \\
  const jump_to_bottom = useCallback(() => {

    const __el = __scroll_ref.current
    if (!__el) return
    __el.scrollTo({ top: __el.scrollHeight, behavior: 'smooth' })
    __pinned.current = true
    set_unseen(0)

  }, [])

  if (forbidden) {
    return (
      <div className="min-h-[60vh] grid place-items-center text-center">
        <div>
          <p className="text-[20px] font-medium text-foreground">403 — Forbidden</p>
          <p className="mt-2 text-[14px] text-foreground/50">This page is restricted to the operator.</p>
        </div>
      </div>
    )
  }

  const __sys_mem_pct = live && live.sys_total_mb > 0
    ? Math.round(((live.sys_total_mb - live.sys_free_mb) / live.sys_total_mb) * 100)
    : 0

  // - RAM fill color naik dari ijo → amber → merah seiring makin penuh. - \\
  const __ram_fill = __sys_mem_pct >= 90
    ? '[&_[data-slot=fill]]:bg-rose-500/80'
    : __sys_mem_pct >= 75
      ? '[&_[data-slot=fill]]:bg-amber-500/80'
      : '[&_[data-slot=fill]]:bg-emerald-500/70'

  // - Load = utilisasi CPU SISTEM saat ini (0-100). >=85 merah, >=60 amber, else ijo. typeof - \\
  // - check biar server lama (belum punya sys_cpu_pct) nampil '—', bukan 'undefined%'.        - \\
  const __load_pct  = live && typeof live.sys_cpu_pct === 'number' ? live.sys_cpu_pct : null
  const __load_tone = __load_pct === null ? 'muted' : __load_pct >= 85 ? 'bad' : __load_pct >= 60 ? 'warn' : 'ok'

  return (
    <div className="space-y-6">

      <SectionHeader
        icon ={<Pulse2 size={18} color="rgba(255,255,255,0.5)" weight="Bold" />}
        title="System"
      />

      {error && <p className="text-[13px] text-rose-400">{error}</p>}

      <Tabs selectedKey={tab} onSelectionChange={k => set_tab(k as typeof tab)}>
        <Tabs.ListContainer>
          <Tabs.List
            aria-label="System view"
            className="w-fit *:h-7 *:w-fit *:px-3.5 *:text-[13px] *:font-normal *:data-[selected=true]:text-accent-foreground"
          >
            <Tabs.Tab id="metrics">Metrics<Tabs.Indicator className="bg-accent" /></Tabs.Tab>
            <Tabs.Tab id="requests">Requests<Tabs.Indicator className="bg-accent" /></Tabs.Tab>
            <Tabs.Tab id="nodes">Nodes<Tabs.Indicator className="bg-accent" /></Tabs.Tab>
            <Tabs.Tab id="console">Console<Tabs.Indicator className="bg-accent" /></Tabs.Tab>
          </Tabs.List>
        </Tabs.ListContainer>
      </Tabs>

      {/* metrics tab */}
      {tab === 'metrics' && (
        <div className="pt-5 space-y-5">

          <div className="grid grid-cols-2 xl:grid-cols-4 gap-3">
            <StatCard
              icon ={<ServerSquare size={13} color={__C_RAM} />} label="Memory (RSS)"
              value={live?.rss_mb ?? null} unit="MB" decimals={1} sub={live ? `heap ${live.heap_mb}` : undefined}
              tip  ="Resident memory held by the Node process — V8 heap plus off-heap buffers."
              data ={history} field="rss_mb" color={__C_RAM}
            />
            <StatCard
              icon ={<CpuBolt size={13} color={__C_CPU} />} label="CPU"
              value={live?.cpu_pct ?? null} unit="%" sub={live ? `${live.cores} cores` : undefined}
              tip  ="Process CPU usage since the last 2s sample. Can exceed 100% across multiple cores."
              data ={history} field="cpu_pct" color={__C_CPU}
            />
            <StatCard
              icon ={<Bolt size={13} color={__C_RPS} />} label="Requests / sec"
              value={live?.rps ?? null}
              tip  ="HTTP requests reaching the server, averaged over the last 3 seconds."
              data ={history} field="rps" color={__C_RPS}
            />
            <StatCard
              icon ={<Global size={13} color={__C_WS} />} label="WS connections"
              value={live?.ws_conns ?? null}
              tip  ="Live executor WebSocket sessions connected right now."
              data ={history} field="ws_conns" color={__C_WS}
            />
          </div>

          <div className="grid grid-cols-1 xl:grid-cols-2 gap-3">
            <Card>
              <Card.Header>
                <Card.Title style={{ letterSpacing: '-0.3px' }}>Memory</Card.Title>
                <Card.Description className="mt-0.5">
                  {live ? `${live.rss_mb} MB RSS · ${live.heap_mb} MB heap` : 'Process memory over time'}
                </Card.Description>
              </Card.Header>
              <TrendChart
                data  ={history}
                series={[
                  { field: 'rss_mb',  color: __C_RAM,   label: 'RSS'      },
                  { field: 'heap_mb', color: '#22d3ee', label: 'Heap'     },
                  { field: 'ext_mb',  color: '#64748b', label: 'External' },
                ]}
              />
            </Card>
            <Card>
              <Card.Header>
                <Card.Title style={{ letterSpacing: '-0.3px' }}>Requests / sec</Card.Title>
                <Card.Description className="mt-0.5">
                  {live ? `${live.rps} req/s right now` : 'Request rate over time'}
                </Card.Description>
              </Card.Header>
              <TrendChart data={history} series={[{ field: 'rps', color: __C_RPS, label: 'RPS' }]} />
            </Card>
          </div>

          {/* runtime info + service health */}
          <Card>
            <Card.Header><Card.Title>Runtime</Card.Title></Card.Header>
            <Card.Content>
              <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-4 gap-x-6 gap-y-4 text-[13px]">
                <InfoStat label="Uptime"     value={live ? fmt_uptime(live.uptime_s) : '—'} />
                <InfoStat label="Process ID" value={live ? String(live.pid) : '—'} />
                <InfoStat label="Node"       value={live?.node_version ?? '—'} />
                <InfoStat
                  label="Load"
                  value={__load_pct === null ? '—' : `${__load_pct}%`}
                  tone ={__load_tone}
                />

                {/* System RAM — progress bar (used%) + free on the right; exact % shows on hover */}
                <div className="flex flex-col gap-1">
                  <span className="text-[11px] text-foreground/40">System RAM</span>
                  <UITooltip delay={0}>
                    <UITooltip.Trigger>
                      <div className="flex items-center gap-2">
                        <ProgressBar
                          aria-label="System RAM used"
                          value     ={__sys_mem_pct}
                          minValue  ={0}
                          maxValue  ={100}
                          className ={cn(
                            'flex-1 min-w-0 [&_[data-slot=track]]:h-1.5 [&_[data-slot=track]]:rounded-full [&_[data-slot=track]]:bg-white/[0.06] [&_[data-slot=fill]]:rounded-full',
                            __ram_fill,
                          )}
                        >
                          <ProgressBar.Track>
                            <ProgressBar.Fill />
                          </ProgressBar.Track>
                        </ProgressBar>
                        <span className="shrink-0 text-[13px] tabular-nums text-foreground/85">
                          {live ? `${fmt_mem(live.sys_free_mb)} free` : '—'}
                        </span>
                      </div>
                    </UITooltip.Trigger>
                    <UITooltip.Content showArrow>
                      <UITooltip.Arrow />
                      <p>{live ? `${__sys_mem_pct}% used` : '—'}</p>
                    </UITooltip.Content>
                  </UITooltip>
                </div>

                <InfoStat label="Off-heap" value={live ? `${live.ext_mb} MB` : '—'} />
                <InfoStat
                  label     ="Redis"
                  value     ={redis ? (redis.enabled ? (redis.status === 'ok' ? 'Alive' : 'Down') : 'disabled') : '—'}
                  valueRight={redis && redis.enabled && redis.latency_ms >= 0 ? `${redis.latency_ms} ms` : undefined}
                  tone      ={redis ? (!redis.enabled ? 'muted' : redis.status === 'ok' ? 'ok' : 'bad') : 'muted'}
                />
                <InfoStat
                  label     ="Redis memory"
                  value     ={redis && redis.enabled ? `${fmt_mem(redis.used_memory_mb ?? 0)}${redis.max_memory_mb ? ` / ${fmt_mem(redis.max_memory_mb)}` : ''}` : '—'}
                  valueRight={redis && redis.enabled && typeof redis.keys === 'number' ? `${fmt_num(redis.keys)} keys` : undefined}
                  sub       ={redis && redis.enabled ? (redis.aof_enabled ? 'AOF on' : 'RDB only') : undefined}
                  tone      ="muted"
                />
                <InfoStat
                  label     ="Database"
                  value     ={db ? (db.ok ? 'Alive' : 'Down') : '—'}
                  valueRight={db && db.latency_ms >= 0 ? `${db.latency_ms} ms` : undefined}
                  tone      ={db ? (db.ok ? 'ok' : 'bad') : 'muted'}
                />
              </div>
            </Card.Content>
          </Card>

        </div>
      )}

      {/* requests tab */}
      {tab === 'requests' && (() => {
        const __r            = requests
        const __total        = __r?.total ?? 0
        const __errs         = __r?.errors ?? 0
        const __rate         = __total > 0 ? (__errs / __total) * 100 : 0
        const __region_users = (__r?.regions ?? []).reduce((a, x) => a + x.count, 0)
        const __since_s      = __r ? Math.floor((Date.now() - __r.since) / 1000) : 0
        const __status_max   = Math.max(1, ...(__r?.statuses ?? []).map(s => s.count))
        const __method_max   = Math.max(1, ...(__r?.methods ?? []).map(m => m.count))
        const __classes      = [2, 3, 4, 5].map(c => ({
          c,
          count: (__r?.statuses ?? []).filter(s => Math.floor(s.code / 100) === c).reduce((a, b) => a + b.count, 0),
        }))

        return (
          <div className="pt-5 space-y-5">

            <div className="grid grid-cols-2 xl:grid-cols-4 gap-3">
              <ReqStat icon={<Bolt size={13} color="#10b981" />}                     label="Total requests" value={__total} sub={`since ${fmt_uptime(__since_s)}`} />
              <ReqStat icon={<DangerTriangle size={13} color="#fbbf24" weight="Bold" />} label="Error rate" value={__rate} decimals={1} unit="%" sub={`${fmt_num(__errs)} errors`} tone={__rate >= 5 ? 'bad' : __rate > 0 ? 'warn' : 'ok'} />
              <ReqStat icon={<Global size={13} color="#3b82f6" />}                   label="Active users"   value={__region_users} sub={`${(__r?.regions ?? []).length} regions`} />
              <ReqStat icon={<ServerSquare size={13} color="#8b5cf6" />}             label="Endpoints"      value={(__r?.top_paths ?? []).length} sub="tracked" />
            </div>

            {/* region map — RegionMap renders its OWN Card.Header (Top Region / Visitors by  */}
            {/* country / region) + Card.Content; parent only supplies the <Card> shell so the  */}
            {/* header isn't doubled. matches the rewards-page usage.                            */}
            <Card>
              <RegionMap data={(__r?.regions ?? []).map(x => ({ region: x.region, count: x.count }))} />
            </Card>

            {/* requests detail — masonry (CSS multicol): cards flow into 2 columns and pack   */}
            {/* tight top-to-bottom, so a short card's leftover space is filled by the next      */}
            {/* card instead of stretching. break-inside-avoid keeps each card whole.            */}
            <div className="columns-1 xl:columns-2 gap-3 [&>*]:mb-3 [&>*]:break-inside-avoid">

              {/* top endpoints */}
              <Card>
                <Card.Header>
                  <Card.Title style={{ letterSpacing: '-0.3px' }}>Top endpoints</Card.Title>
                  <Card.Description className="mt-0.5">Most-hit paths (ids normalized)</Card.Description>
                </Card.Header>
                <Card.Content>
                  {(__r?.top_paths ?? []).length === 0 ? (
                    <p className="py-8 text-center text-[14px] text-foreground/40">No requests captured yet.</p>
                  ) : (
                    <Table>
                      <Table.ScrollContainer>
                        <Table.Content aria-label="Top endpoints" className="min-w-[480px]">
                          <Table.Header>
                            <Table.Column id="path" isRowHeader>Endpoint</Table.Column>
                            <Table.Column id="count">Reqs</Table.Column>
                            <Table.Column id="err">Errors</Table.Column>
                            <Table.Column id="ms">Avg</Table.Column>
                          </Table.Header>
                          <Table.Body>
                            {(__r?.top_paths ?? []).slice(0, 18).map((p, i) => (
                              <Table.Row id={`${p.path}-${i}`} key={`${p.path}-${i}`}>
                                <Table.Cell><span className="font-mono text-[12px] text-foreground/75">{p.path}</span></Table.Cell>
                                <Table.Cell><span className="tabular-nums text-foreground/70">{fmt_num(p.count)}</span></Table.Cell>
                                <Table.Cell>{p.err > 0 ? <Chip size="sm" variant="soft" color="danger">{fmt_num(p.err)}</Chip> : <span className="text-foreground/25">—</span>}</Table.Cell>
                                <Table.Cell><span className="tabular-nums text-foreground/55">{p.avg_ms} ms</span></Table.Cell>
                              </Table.Row>
                            ))}
                          </Table.Body>
                        </Table.Content>
                      </Table.ScrollContainer>
                    </Table>
                  )}
                </Card.Content>
              </Card>

              {/* status codes — API analytics */}
              <Card className="self-start">
                <Card.Header>
                  <Card.Title style={{ letterSpacing: '-0.3px' }}>Status codes</Card.Title>
                  <Card.Description className="mt-0.5">Response classes + top codes (404, 403, …)</Card.Description>
                </Card.Header>
                <Card.Content className="space-y-4">
                  <div className="space-y-2.5">
                    <div className="flex h-2.5 w-full overflow-hidden rounded-full bg-white/[0.05]">
                      {(() => {
                        const __ct = __classes.reduce((a, b) => a + b.count, 0) || 1
                        return __classes.filter(d => d.count > 0).map(d => (
                          <div key={d.c} style={{ width: `${(d.count / __ct) * 100}%`, background: status_color(d.c * 100) }} />
                        ))
                      })()}
                    </div>
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
                      {__classes.map(d => (
                        <span key={d.c} className="inline-flex items-center gap-1.5 text-[13px]">
                          <span className="size-2.5 rounded-full" style={{ background: status_color(d.c * 100) }} />
                          <span className="text-foreground/45">{d.c}xx</span>
                          <span className="font-medium tabular-nums text-foreground/80">{fmt_num(d.count)}</span>
                        </span>
                      ))}
                    </div>
                  </div>
                  <div className="space-y-2">
                    {(__r?.statuses ?? []).length === 0
                      ? <p className="py-2 text-center text-[13px] text-foreground/40">No responses yet.</p>
                      : (__r?.statuses ?? []).slice(0, 10).map(s => (
                          <BarRow
                            key  ={s.code}
                            label={<span className="font-mono tabular-nums" style={{ color: status_color(s.code) }}>{s.code}</span>}
                            count={s.count} max={__status_max} color={status_color(s.code)}
                          />
                        ))}
                  </div>
                </Card.Content>
              </Card>

              <Card>
                <Card.Header>
                  <Card.Title style={{ letterSpacing: '-0.3px' }}>Top user agents</Card.Title>
                  <Card.Description className="mt-0.5">Clients / executors by request volume</Card.Description>
                </Card.Header>
                <Card.Content>
                  {(__r?.top_uas ?? []).length === 0 ? (
                    <p className="py-8 text-center text-[14px] text-foreground/40">No user agents captured yet.</p>
                  ) : (
                    <div className="space-y-2.5">
                      {(__r?.top_uas ?? []).slice(0, 10).map((u, i) => (
                        <div key={i} className="flex items-center gap-3">
                          <span className="flex-1 truncate font-mono text-[12px] text-foreground/70" title={u.ua}>{u.ua}</span>
                          <span className="shrink-0 text-[12px] tabular-nums text-foreground/55">{fmt_num(u.count)}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </Card.Content>
              </Card>

              <Card>
                <Card.Header>
                  <Card.Title style={{ letterSpacing: '-0.3px' }}>Top API keys</Card.Title>
                  <Card.Description className="mt-0.5">Bearer keys by volume (masked) + owner</Card.Description>
                </Card.Header>
                <Card.Content>
                  {(__r?.top_api_keys ?? []).length === 0 ? (
                    <p className="py-8 text-center text-[14px] text-foreground/40">No API-key traffic captured yet.</p>
                  ) : (
                    <Table>
                      <Table.ScrollContainer>
                        <Table.Content aria-label="Top API keys" className="min-w-[360px]">
                          <Table.Header>
                            <Table.Column id="key" isRowHeader>Key</Table.Column>
                            <Table.Column id="owner">Owner</Table.Column>
                            <Table.Column id="count">Reqs</Table.Column>
                          </Table.Header>
                          <Table.Body>
                            {(__r?.top_api_keys ?? []).map((k, i) => (
                              <Table.Row id={`${k.key}-${i}`} key={`${k.key}-${i}`}>
                                <Table.Cell><span className="font-mono text-[12px] text-foreground/75">{k.key}</span></Table.Cell>
                                <Table.Cell><span className="font-mono text-[12px] text-foreground/55">{k.owner ?? '—'}</span></Table.Cell>
                                <Table.Cell><span className="tabular-nums text-foreground/70">{fmt_num(k.count)}</span></Table.Cell>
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
                  <Card.Title style={{ letterSpacing: '-0.3px' }}>Slowest endpoints</Card.Title>
                  <Card.Description className="mt-0.5">Highest average latency (≥5 reqs)</Card.Description>
                </Card.Header>
                <Card.Content>
                  {(() => {
                    const __slow = [...(__r?.top_paths ?? [])].filter(p => p.count >= 5).sort((a, b) => b.avg_ms - a.avg_ms).slice(0, 10)
                    return __slow.length === 0 ? (
                      <p className="py-8 text-center text-[14px] text-foreground/40">Not enough data yet.</p>
                    ) : (
                      <div className="space-y-2.5">
                        {__slow.map((p, i) => (
                          <div key={i} className="flex items-center gap-3">
                            <span className="flex-1 truncate font-mono text-[12px] text-foreground/70" title={p.path}>{p.path}</span>
                            <span className="shrink-0 text-[12px] tabular-nums text-amber-300/90">{p.avg_ms} ms</span>
                          </div>
                        ))}
                      </div>
                    )
                  })()}
                </Card.Content>
              </Card>

              <Card>
                <Card.Header>
                  <Card.Title style={{ letterSpacing: '-0.3px' }}>Methods</Card.Title>
                  <Card.Description className="mt-0.5">Request verb mix</Card.Description>
                </Card.Header>
                <Card.Content className="space-y-2">
                  {(__r?.methods ?? []).length === 0
                    ? <p className="py-4 text-center text-[14px] text-foreground/40">—</p>
                    : (__r?.methods ?? []).map(m => (
                        <BarRow key={m.method} label={<span className="font-mono">{m.method}</span>} count={m.count} max={__method_max} color="#8b5cf6" />
                      ))}
                </Card.Content>
              </Card>
            </div>

          </div>
        )
      })()}

      {/* nodes tab */}
      {tab === 'nodes' && (
        <div className="pt-5 space-y-4">

          <SectionHeader
            icon ={<ServerSquare size={16} color="rgba(255,255,255,0.5)" weight="Bold" />}
            title="Regions"
            right={<Chip size="sm" variant="soft">{(live ? 1 : 0) + nodes.filter(n => n.metrics).length}</Chip>}
          />

          {(() => {
            const __days_left = Math.ceil((Date.parse(__RELAY_CREDIT_EXPIRES_ISO) - Date.now()) / 86_400_000)
            const __urgent    = __days_left <= 30
            return (
              <Card className={cn('border', __urgent ? 'border-amber-500/40' : 'border-white/5')}>
                <Card.Content className="flex items-center gap-3 px-4 py-3">
                  <DangerTriangle size={16} color={__urgent ? '#f59e0b' : 'rgba(255,255,255,0.35)'} weight="Bold" />
                  <p className="text-[13px] text-foreground/60">
                    Relay node hosting credit expires on <span className="text-foreground/85">{__RELAY_CREDIT_EXPIRES_ISO}</span>
                    {' '}({__days_left > 0 ? `${__days_left} days left` : 'expired'}) — upgrade the hosting account to keep regional nodes online.
                  </p>
                </Card.Content>
              </Card>
            )
          })()}

          {/* globe pemanis: arc komunikasi antar region realtime, di atas tabel detail. - \\ */}
          {regions.length >= 2 && (
            <Card className="overflow-hidden border border-white/5">
              <Card.Content className="relative h-[300px] p-0 sm:h-[420px]">
                <SystemGlobe regions={regions} />
              </Card.Content>
            </Card>
          )}

          {(() => {
            if (regions.length === 0) return <p className="py-8 text-center text-[14px] text-foreground/40">No regions resolved.</p>

            return (
              <Table>
                <Table.ScrollContainer>
                  <Table.Content aria-label="Regions" className="min-w-[620px] whitespace-nowrap">
                    <Table.Header>
                      <Table.Column id="region" isRowHeader>Region</Table.Column>
                      <Table.Column id="cpu">CPU</Table.Column>
                      <Table.Column id="ram">RAM</Table.Column>
                      <Table.Column id="rps">RPS</Table.Column>
                      <Table.Column id="conns">Conns</Table.Column>
                      <Table.Column id="load">Load</Table.Column>
                    </Table.Header>
                    <Table.Body>
                      {regions.map(r => {
                        const __mp = r.mem_total > 0 ? Math.round((r.mem_used / r.mem_total) * 100) : 0
                        return (
                          <Table.Row
                            id        ={r.key}
                            key       ={r.key}
                            onAction  ={() => { set_sel_region(r); region_modal.open() }}
                            className ="cursor-pointer transition-colors duration-150 hover:bg-white/[0.03]"
                          >
                            <Table.Cell>
                              <span className="inline-flex items-center gap-2">
                                <span className={cn('size-2 rounded-full', r.online ? 'bg-emerald-400' : 'bg-rose-400')} />
                                <span className="font-medium text-white/85">{r.name}</span>
                                <Chip size="sm" variant="soft">{r.host}</Chip>
                              </span>
                            </Table.Cell>
                            <Table.Cell><span className="tabular-nums text-foreground/70">{r.cpu}%</span></Table.Cell>
                            <Table.Cell><span className="tabular-nums text-foreground/70">{__mp}%</span></Table.Cell>
                            <Table.Cell><span className="tabular-nums text-foreground/70">{r.rps}</span></Table.Cell>
                            <Table.Cell><span className="tabular-nums text-foreground/70">{r.conns}</span></Table.Cell>
                            <Table.Cell><span className="tabular-nums text-foreground/55">{r.loadavg[0]?.toFixed(2) ?? '0.00'}</span></Table.Cell>
                          </Table.Row>
                        )
                      })}
                    </Table.Body>
                  </Table.Content>
                </Table.ScrollContainer>
              </Table>
            )
          })()}

        </div>
      )}

      <RegionDetailModal state={region_modal} r={sel_region} />

      {/* console tab */}
      {tab === 'console' && (
        <div className="pt-5 space-y-3">

          <div className="flex flex-wrap items-center gap-2">
            <InputGroup className="flex-1 min-w-[200px]">
              <InputGroup.Prefix>
                <Magnifer size={15} color="rgba(255,255,255,0.4)" />
              </InputGroup.Prefix>
              <InputGroup.Input
                value      ={search}
                onChange   ={e => set_search(e.target.value)}
                placeholder="Filter console…"
                aria-label ="Filter console"
              />
            </InputGroup>

            <Tabs selectedKey={level} onSelectionChange={k => set_level(k as typeof level)}>
              <Tabs.ListContainer>
                <Tabs.List
                  aria-label="Log level"
                  className ="w-fit *:h-7 *:w-fit *:px-3 *:text-[13px] *:font-normal *:data-[selected=true]:text-accent-foreground"
                >
                  <Tabs.Tab id="all">All<Tabs.Indicator className="bg-accent" /></Tabs.Tab>
                  <Tabs.Tab id="log">Log<Tabs.Indicator className="bg-accent" /></Tabs.Tab>
                  <Tabs.Tab id="warn">Warn<Tabs.Indicator className="bg-accent" /></Tabs.Tab>
                  <Tabs.Tab id="error">Error<Tabs.Indicator className="bg-accent" /></Tabs.Tab>
                </Tabs.List>
              </Tabs.ListContainer>
            </Tabs>

            <UITooltip delay={0}>
              <Button
                size     ="sm"
                variant  ="secondary"
                className="!text-rose-400 !bg-rose-500/10 hover:!bg-rose-500/20"
                onPress  ={() => { set_lines([]); set_unseen(0) }}
              >
                <TrashBinMinimalistic size={14} color="#fb7185" />
                <span>Clear</span>
              </Button>
              <UITooltip.Content showArrow>
                <UITooltip.Arrow />
                <p>Clear the console view</p>
              </UITooltip.Content>
            </UITooltip>
          </div>

          <Card className="relative overflow-hidden">
            <ScrollShadow
              ref      ={__scroll_ref}
              onScroll ={recompute_scroll}
              size     ={30}
              className="console-mono h-[60vh] text-[12px] leading-relaxed"
            >
              {__view_lines.map(l => (
                  <div
                    key      ={l.__k}
                    className={cn('flex gap-2 px-3 py-0.5 hover:bg-white/[0.02]', l.__fresh && 't-logline')}
                  >
                    <span className="shrink-0 text-foreground/25 tabular-nums">{fmt_clock(l.ts)}</span>
                    <span className={cn(
                      'whitespace-pre-wrap break-all',
                      l.level === 'error' ? 'text-rose-400/90' : l.level === 'warn' ? 'text-amber-300/90' : 'text-foreground/70',
                    )}>
                      {l.__segs.map((seg, si) => (
                        <span key={si} style={seg.color || seg.bold ? { color: seg.color, fontWeight: seg.bold ? 600 : undefined } : undefined}>
                          {seg.text}
                        </span>
                      ))}
                    </span>
                  </div>
                ))}
            </ScrollShadow>

            {__view_lines.length === 0 && (
              <div
                className="pointer-events-none absolute inset-0 grid place-items-center"
                style={{ fontFamily: 'var(--font-sans)' }}
              >
                <div className="flex flex-col items-start gap-2 text-foreground/40">
                  <Command size={28} weight="Linear" color="rgba(255,255,255,0.4)" />
                  <p className="text-[14px]">No console output captured yet.</p>
                </div>
              </div>
            )}

            {unseen > 0 && (
              <div className="pointer-events-none absolute inset-x-0 bottom-3 z-10 flex justify-center">
                <button
                  onClick  ={jump_to_bottom}
                  className="t-newpill pointer-events-auto inline-flex items-center gap-1.5 h-7 pl-2.5 pr-3 rounded-full bg-white/[0.08] backdrop-blur-md border border-white/[0.14] text-foreground/90 text-[12px] font-medium shadow-lg shadow-black/40 transition-colors hover:bg-white/[0.14]"
                >
                  <AltArrowDown size={13} weight="Linear" color="currentColor" />
                  {unseen} new {unseen === 1 ? 'log' : 'logs'}
                </button>
              </div>
            )}
          </Card>

          <p className="text-[11px] text-foreground/30">
            Showing the last {__CONSOLE_VIEW} of {lines.length} captured lines · in-memory, cleared on restart.
          </p>

        </div>
      )}

    </div>
  )

}

// - small key/value stat used in the Runtime card. tone colors the value (ok/warn/bad/muted). - \\
// - valueRight renders inline to the right of the value (mis. latency di sebelah status).      - \\
function InfoStat({ icon, label, value, sub, tone, valueRight }: {
  icon      ?: React.ReactNode
  label      : string
  value      : string
  sub       ?: string
  tone      ?: 'ok' | 'warn' | 'bad' | 'muted'
  valueRight?: string
}) {

  const __tone = tone === 'ok' ? 'text-emerald-400'
    : tone === 'warn' ? 'text-amber-400'
    : tone === 'bad' ? 'text-rose-400'
    : 'text-foreground/85'

  return (
    <div className="flex flex-col gap-0.5">
      <span className="flex items-center gap-1.5 text-[11px] text-foreground/40">{icon}{label}</span>
      <span className="flex items-baseline gap-1.5">
        <span className={cn('text-[14px] tabular-nums', __tone)}>{value}</span>
        {valueRight && <span className="text-[11px] text-foreground/35 tabular-nums">{valueRight}</span>}
      </span>
      {sub && <span className="text-[11px] text-foreground/35 tabular-nums">{sub}</span>}
    </div>
  )

}
