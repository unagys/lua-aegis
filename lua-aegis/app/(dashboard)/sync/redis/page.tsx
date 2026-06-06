'use client'

// - operator Redis tab. live (5s poll) view of the session-cache Redis, designed to mirror the System  - \\
// - tab: tab-based nav (Overview / Sessions / Keyspace), rolling t-digit stat numbers, sparklines fed   - \\
// - by a client-side history ring, and staggered card entrances. data from GET /api/v3/system/redis     - \\
// - (operator-gated → 403 renders the forbidden screen). motion is crisp + transform/opacity only;      - \\
// - sparklines never re-animate on poll; everything respects prefers-reduced-motion.                    - \\

import { useCallback, useEffect, useRef, useState } from 'react'
import { Area, AreaChart, ResponsiveContainer } from 'recharts'
import { Card }         from '@hui-component/card'
import { Chip }         from '@hui-component/chip'
import { Table }        from '@hui-component/table'
import { Tabs }         from '@hui-component/tabs'
import { ProgressBar }  from '@hui-component/progress'
import { ScrollShadow } from '@hui-component/scroll-shadow'
import {
  ServerSquare, Bolt, Pulse2,
  UserRounded, DangerTriangle, CheckCircle,
  Database, ClockCircle, Key,
  Folder, FolderOpen, DocumentText, AltArrowDown,
}                       from '@solar-icons/react'
import { cn }           from '@/lib/utils'
import RedisFlow        from './_flow'

// !!! response shape — mirrors v3.system_redis.controller.ts (kept local so this client bundle never   - \\
// !!! imports the server-side redis_stats module). - \\

interface redis_health {
  enabled          : boolean
  status           : string
  latency_ms       : number
  version          : string
  uptime_s         : number
  used_memory_mb   : number
  peak_memory_mb   : number
  max_memory_mb    : number
  fragmentation    : number
  keys             : number
  eviction_policy  : string
  aof_enabled      : boolean
  rdb_last_save_s  : number
  connected_clients: number
  ops_per_sec      : number
  evicted_keys     : number
  expired_keys     : number
  keyspace_hits    : number
  keyspace_misses  : number
}

interface session_sample {
  session_id  : string
  executor    : string | null
  protocol    : string | null
  started     : boolean
  ws          : boolean
  expires_in_s: number
  project_id  : string | null
  kick_pending: boolean
}

interface redis_sessions {
  scanned          : number
  truncated        : boolean
  active           : number
  preauth          : number
  expired_lingering: number
  kick_pending     : number
  expiring_soon    : number
  ws_active        : number
  http_active      : number
  v8               : number
  v9               : number
  by_project       : { project_id: string; active: number; preauth: number }[]
  sample           : session_sample[]
}

interface hb_error { ts: number; reason: string; session: string | null }

interface redis_keyspace {
  total      : number
  total_bytes: number
  scanned    : number
  truncated  : boolean
  buckets    : { namespace: string; count: number; bytes: number }[]
}

interface redis_payload { health: redis_health; sessions: redis_sessions; keyspace: redis_keyspace; hb_errors: hb_error[]; total_kicks: number }

type tab_id = 'overview' | 'sessions' | 'keyspace' | 'flow'

interface ring_sample { mem: number; keys: number; ops: number; lat: number }

const __POLL_MS = 5000
const __HIST_CAP = 40

const __C_MEM  = '#3b82f6'
const __C_KEYS = '#8b5cf6'
const __C_OPS  = '#10b981'
const __C_LAT  = '#f59e0b'
const __C_ACT  = '#10b981'
const __C_PRE  = '#f59e0b'

// - card entrance: fade + 8px rise, crisp ease-out, gated for reduced motion. delay set inline per     - \\
// - index for a 40ms stagger; fill-mode backwards holds the from-state during the delay.               - \\
const __enter = 'animate-in fade-in slide-in-from-bottom-2 duration-300 ease-out motion-reduce:animate-none'
const __stagger = (i: number): React.CSSProperties => ({ animationDelay: `${i * 40}ms`, animationFillMode: 'backwards' })

// - capitalize the first letter of a displayed enum/status value (e.g. "noeviction" → "Noeviction"). - \\
const __cap = (s: string): string => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s)

interface ks_file   { name: string; label: string; count: number; bytes: number }
interface ks_folder { folder: string; label: string; count: number; bytes: number; children: ks_file[] }

// - group flat keyspace buckets ("sess:row", "nonce:heartbeat", "execlog") into a 2-level file tree:  - \\
// - first segment = folder, remainder = file. single-segment namespaces become top-level files.       - \\
function build_ks_tree(buckets: { namespace: string; count: number; bytes: number }[]): { folders: ks_folder[]; standalone: ks_file[] } {

  const __folders    = new Map<string, ks_file[]>()
  const __standalone : ks_file[] = []

  for (const __b of buckets) {
    const __i = __b.namespace.indexOf(':')
    if (__i === -1) {
      __standalone.push({ name: __b.namespace, label: __cap(__b.namespace), count: __b.count, bytes: __b.bytes })
      continue
    }
    const __folder = __b.namespace.slice(0, __i)
    const __leaf   = __b.namespace.slice(__i + 1)
    const __arr    = __folders.get(__folder) ?? []
    __arr.push({ name: __b.namespace, label: __cap(__leaf), count: __b.count, bytes: __b.bytes })
    __folders.set(__folder, __arr)
  }

  const __folder_list: ks_folder[] = [...__folders.entries()].map(([folder, children]) => ({
    folder,
    label   : __cap(folder),
    count   : children.reduce((__a, __c) => __a + __c.count, 0),
    bytes   : children.reduce((__a, __c) => __a + __c.bytes, 0),
    children: children.sort((__a, __b) => __b.bytes - __a.bytes || __b.count - __a.count),
  })).sort((__a, __b) => __b.bytes - __a.bytes || __b.count - __a.count)

  return { folders: __folder_list, standalone: __standalone.sort((__a, __b) => __b.bytes - __a.bytes || __b.count - __a.count) }

}

// !!! formatters !!! \\

function fmt_mem(mb: number): string {

  if (!Number.isFinite(mb)) return '—'
  return mb >= 1024 ? `${(mb / 1024).toFixed(1)} GB` : `${Math.round(mb)} MB`

}

function fmt_num(n: number | null | undefined): string {

  if (n == null || !Number.isFinite(n)) return '—'
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`
  if (n >= 1_000)     return `${(n / 1_000).toFixed(1)}k`
  return String(n)

}

function fmt_bytes(b: number): string {

  if (!Number.isFinite(b) || b <= 0) return '0 B'
  if (b < 1024)       return `${b} B`
  if (b < 1_048_576)  return `${(b / 1024).toFixed(1)} KB`
  return `${(b / 1_048_576).toFixed(1)} MB`

}

function fmt_secs(s: number): string {

  if (!Number.isFinite(s)) return '—'
  if (s <= 0)  return 'expired'
  if (s < 60)  return `${s}s`
  const __m = Math.floor(s / 60)
  if (__m < 60) return `${__m}m ${s % 60}s`
  const __h = Math.floor(__m / 60)
  return `${__h}h ${__m % 60}m`

}

function fmt_uptime(s: number): string {

  if (!Number.isFinite(s) || s < 0) return '—'
  const __d = Math.floor(s / 86400)
  const __h = Math.floor((s % 86400) / 3600)
  const __m = Math.floor((s % 3600) / 60)
  if (__d > 0) return `${__d}d ${__h}h`
  if (__h > 0) return `${__h}h ${__m}m`
  return `${__m}m`

}

function fmt_ago(unix_s: number): string {

  if (!Number.isFinite(unix_s) || unix_s <= 0) return '—'
  const __diff = Math.floor(Date.now() / 1000) - unix_s
  if (__diff < 60)   return `${__diff}s ago`
  const __m = Math.floor(__diff / 60)
  if (__m < 60)      return `${__m}m ago`
  const __h = Math.floor(__m / 60)
  return `${__h}h ago`

}

function fmt_when(ms: number): string {

  if (!Number.isFinite(ms)) return '—'
  const __diff = Math.floor((Date.now() - ms) / 1000)
  if (__diff < 60) return `${__diff}s ago`
  const __m = Math.floor(__diff / 60)
  if (__m < 60)    return `${__m}m ago`
  const __h = Math.floor(__m / 60)
  if (__h < 24)    return `${__h}h ago`
  return `${Math.floor(__h / 24)}d ago`

}

// - prettify a raw reason/enum for display: underscores → spaces, first letter capitalized. - \\
const __pretty = (s: string): string => __cap(s.replace(/_/g, ' '))

// !!! presentational primitives (match System tab) !!! \\

function AnimatedNumber({ value, decimals = 0, className }: {
  value    : number | null
  decimals?: number
  className?: string
}) {

  const __prev = useRef<number | null>(value)
  const __dir  = value !== null && __prev.current !== null && value < __prev.current ? 1 : -1
  useEffect(() => { __prev.current = value })

  if (value === null || !Number.isFinite(value)) return <span className={className}>—</span>

  const __chars = value.toFixed(decimals).split('')

  return (
    <span
      className={cn('t-digit-group is-animating', className)}
      style    ={{ ['--digit-dir-y' as string]: __dir } as React.CSSProperties}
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

function Sparkline({ data, color, id }: { data: number[]; color: string; id: string }) {

  if (data.length < 2) return <div className="h-10 w-full" />

  const __d = data.map((v, i) => ({ i, v }))

  return (
    <div
      className="h-10 w-full opacity-60"
      style    ={{
        maskImage      : 'linear-gradient(90deg, transparent 0%, black 14%, black 86%, transparent 100%)',
        WebkitMaskImage: 'linear-gradient(90deg, transparent 0%, black 14%, black 86%, transparent 100%)',
      }}
    >
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={__d} margin={{ top: 3, right: 0, bottom: 0, left: 0 }}>
          <defs>
            <linearGradient id={`rg_${id}`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%"   stopColor={color} stopOpacity={0.5}  />
              <stop offset="60%"  stopColor={color} stopOpacity={0.14} />
              <stop offset="100%" stopColor={color} stopOpacity={0}    />
            </linearGradient>
          </defs>
          <Area
            type="monotone" dataKey="v" stroke={color} strokeWidth={1.75}
            strokeLinecap="round" strokeLinejoin="round"
            fill={`url(#rg_${id})`} isAnimationActive={false} dot={false}
          />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  )

}

function StatCard({ icon, label, value, unit, decimals, sub, tone, spark, color, id, style }: {
  icon    : React.ReactNode
  label   : string
  value   : number | null
  unit   ?: string
  decimals?: number
  sub    ?: string
  tone   ?: 'ok' | 'warn' | 'bad' | 'default'
  spark  ?: number[]
  color   : string
  id      : string
  style  ?: React.CSSProperties
}) {

  const __tone = tone === 'ok' ? 'text-emerald-400'
    : tone === 'warn' ? 'text-amber-400'
    : tone === 'bad' ? 'text-rose-400'
    : 'text-foreground'

  return (
    <Card className={cn('relative overflow-hidden', __enter)} style={style}>
      <Card.Content className="p-0">
        <div className={cn('flex flex-col gap-1.5 px-3.5 pt-3', spark ? 'pb-2' : 'pb-3.5')}>
          <span className="flex items-center gap-1.5 text-[12px] text-foreground/40 min-w-0">
            {icon}<span className="truncate">{label}</span>
          </span>
          <span className="flex items-baseline gap-1 whitespace-nowrap">
            <AnimatedNumber
              value    ={value} decimals={decimals}
              className={cn('text-[2rem] font-medium tracking-tight leading-none tabular-nums', __tone)}
            />
            {unit && <span className="text-[13px] text-foreground/40">{unit}</span>}
          </span>
          {sub && <span className="text-[11px] text-foreground/35 tabular-nums">{sub}</span>}
        </div>
        {spark && <Sparkline data={spark} color={color} id={id} />}
      </Card.Content>
    </Card>
  )

}

function InfoStat({ label, value, tone, sub }: {
  label : string
  value : string
  tone ?: 'ok' | 'warn' | 'bad' | 'muted'
  sub  ?: string
}) {

  const __tone = tone === 'ok' ? 'text-emerald-400'
    : tone === 'warn' ? 'text-amber-400'
    : tone === 'bad' ? 'text-rose-400'
    : 'text-foreground/85'

  return (
    <div className="flex flex-col gap-0.5">
      <span className="text-[11px] text-foreground/40">{label}</span>
      <span className={cn('text-[14px] tabular-nums', __tone)}>{value}</span>
      {sub && <span className="text-[11px] text-foreground/35 tabular-nums">{sub}</span>}
    </div>
  )

}

function SectionHeader({ icon, title, right }: { icon: React.ReactNode; title: string; right?: React.ReactNode }) {

  return (
    <div className="flex items-center justify-between gap-3">
      <span className="flex items-center gap-2 text-[18px] font-medium text-foreground">{icon}{title}</span>
      {right}
    </div>
  )

}

// - section sub-header — matches the integrations/discord page (15px medium, tightened tracking) so   - \\
// - section styling stays consistent across the dashboard. optional right slot for a count / meta.    - \\
function SubHeader({ title, right }: { title: string; right?: React.ReactNode }) {

  return (
    <div className="flex items-center justify-between gap-3">
      <h2 className="text-[15px] font-medium text-foreground/80" style={{ letterSpacing: '-0.3px' }}>{title}</h2>
      {right}
    </div>
  )

}

// - shared session table for the WS- and HTTP-heartbeat lists. privacy: opaque fields only (no user). - \\
function SessionTable({ title, count, rows, style }: {
  title : string
  count : number
  rows  : session_sample[]
  style?: React.CSSProperties
}) {

  return (
    <div className={cn('space-y-3', __enter)} style={style}>
      <SubHeader title={title} right={<span className="text-[12px] text-foreground/40 tabular-nums">{fmt_num(count)}</span>} />
      <Card className="overflow-hidden">
        <Card.Content className="p-0">
          <ScrollShadow className="max-h-[340px]">
            <Table>
              <Table.ScrollContainer>
                <Table.Content aria-label={title} className="min-w-[560px]">
                  <Table.Header>
                    <Table.Column id="sid" isRowHeader>Session</Table.Column>
                    <Table.Column id="exec">Executor</Table.Column>
                    <Table.Column id="proto">Proto</Table.Column>
                    <Table.Column id="exp">Expires in</Table.Column>
                    <Table.Column id="proj">Project</Table.Column>
                  </Table.Header>
                  <Table.Body>
                    {rows.map((r, i) => (
                      <Table.Row id={`${r.session_id}-${i}`} key={`${r.session_id}-${i}`}>
                        <Table.Cell><span className="text-[12px] text-foreground/70">{r.session_id}…</span></Table.Cell>
                        <Table.Cell><span className="text-[12px] text-foreground/55">{r.executor ?? <span className="text-foreground/25">—</span>}</span></Table.Cell>
                        <Table.Cell><span className="text-[11px] text-foreground/45">{r.protocol ?? '—'}</span></Table.Cell>
                        <Table.Cell><span className={cn('tabular-nums text-[12px]', r.expires_in_s <= 30 ? 'text-amber-400/90' : 'text-foreground/55')}>{fmt_secs(r.expires_in_s)}</span></Table.Cell>
                        <Table.Cell><span className="text-[11px] text-foreground/40">{r.project_id ? `${r.project_id.slice(0, 8)}…` : '—'}</span></Table.Cell>
                      </Table.Row>
                    ))}
                  </Table.Body>
                </Table.Content>
              </Table.ScrollContainer>
            </Table>
          </ScrollShadow>
          {rows.length === 0 && <p className="px-4 py-8 text-center text-[13px] text-foreground/40">None right now.</p>}
        </Card.Content>
      </Card>
    </div>
  )

}

export default function RedisPage() {

  const [forbidden, set_forbidden] = useState(false)
  const [error,     set_error]     = useState<string | null>(null)
  const [data,      set_data]      = useState<redis_payload | null>(null)
  const [hist,      set_hist]      = useState<ring_sample[]>([])
  const [tab,       set_tab]       = useState<tab_id>('overview')
  const [ks_closed, set_ks_closed] = useState<Set<string>>(new Set())

  const __ks_toggle = (folder: string) => set_ks_closed(__prev => {
    const __next = new Set(__prev)
    if (__next.has(folder)) __next.delete(folder); else __next.add(folder)
    return __next
  })

  const load = useCallback(async () => {

    try {
      const res = await fetch('/api/v3/system/redis', { credentials: 'include', cache: 'no-store' })
      if (res.status === 403) { set_forbidden(true); return }
      const json = await res.json() as { success?: boolean; data?: redis_payload; error?: string }
      if (!res.ok || !json.success || !json.data) { set_error(json.error ?? 'Failed to load'); return }
      const __d = json.data
      set_data(__d)
      set_hist(__h => [...__h, {
        mem : __d.health.used_memory_mb,
        keys: __d.health.keys,
        ops : __d.health.ops_per_sec,
        lat : Math.max(0, __d.health.latency_ms),
      }].slice(-__HIST_CAP))
      set_error(null)
    } catch {
      set_error('Network error')
    }

  }, [])

  useEffect(() => {

    void load()
    const __poll = setInterval(() => void load(), __POLL_MS)
    return () => clearInterval(__poll)

  }, [load])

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

  const __h = data?.health   ?? null
  const __s = data?.sessions ?? null
  const __k = data?.keyspace ?? null

  const __mem_pct = __h && __h.max_memory_mb > 0
    ? Math.min(100, Math.round((__h.used_memory_mb / __h.max_memory_mb) * 100))
    : 0
  const __mem_fill = __mem_pct >= 90
    ? '[&_[data-slot=fill]]:bg-rose-500/80'
    : __mem_pct >= 75
      ? '[&_[data-slot=fill]]:bg-amber-500/80'
      : '[&_[data-slot=fill]]:bg-emerald-500/70'

  const __hit_total = (__h?.keyspace_hits ?? 0) + (__h?.keyspace_misses ?? 0)
  const __hit_rate  = __hit_total > 0 ? Math.round(((__h?.keyspace_hits ?? 0) / __hit_total) * 100) : null

  const __mem_series = hist.map(__x => __x.mem)
  const __key_series = hist.map(__x => __x.keys)
  const __ops_series = hist.map(__x => __x.ops)
  const __lat_series = hist.map(__x => __x.lat)

  const __ks_tree = build_ks_tree(__k?.buckets ?? [])

  const __ws_rows   = (__s?.sample ?? []).filter(__r => __r.started && __r.ws)
  const __http_rows = (__s?.sample ?? []).filter(__r => __r.started && !__r.ws)
  const __errs      = data?.hb_errors ?? []

  return (
    <div className="space-y-6">

      <SectionHeader
        icon ={<ServerSquare size={18} color="rgba(255,255,255,0.5)" weight="Bold" />}
        title="Redis"
        right={
          __h
            ? <Chip size="sm" variant="soft" color={!__h.enabled ? 'default' : __h.status === 'ok' ? 'success' : 'danger'}>
                {!__h.enabled ? 'Disabled' : __h.status === 'ok' ? `Connected · v${__h.version}` : 'Error'}
              </Chip>
            : null
        }
      />

      {error && <p className="text-[13px] text-rose-400">{error}</p>}
      {__h && !__h.enabled && (
        <p className="text-[13px] text-foreground/50">Redis is not configured — the app is running on the Postgres fallback path.</p>
      )}

      <Tabs selectedKey={tab} onSelectionChange={k => set_tab(k as tab_id)}>
        <Tabs.ListContainer>
          <Tabs.List
            aria-label="Redis view"
            className="w-fit *:h-7 *:w-fit *:px-3.5 *:text-[13px] *:font-normal *:data-[selected=true]:text-accent-foreground"
          >
            <Tabs.Tab id="overview">Overview<Tabs.Indicator className="bg-accent" /></Tabs.Tab>
            <Tabs.Tab id="sessions">Sessions<Tabs.Indicator className="bg-accent" /></Tabs.Tab>
            <Tabs.Tab id="keyspace">Keyspace<Tabs.Indicator className="bg-accent" /></Tabs.Tab>
            <Tabs.Tab id="flow">Flow<Tabs.Indicator className="bg-accent" /></Tabs.Tab>
          </Tabs.List>
        </Tabs.ListContainer>
      </Tabs>

      {/* ─ overview ─ */}
      {tab === 'overview' && (
        <div key="overview" className="space-y-4">

          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <StatCard id="mem"  icon={<ServerSquare size={13} color={__C_MEM} />} label="Memory"   value={__h?.used_memory_mb ?? null} unit="MB" decimals={1}
              sub  ={__h && __h.max_memory_mb > 0 ? `of ${fmt_mem(__h.max_memory_mb)} · peak ${fmt_mem(__h.peak_memory_mb)}` : `peak ${fmt_mem(__h?.peak_memory_mb ?? 0)}`}
              spark={__mem_series} color={__C_MEM} style={__stagger(0)} />
            <StatCard id="keys" icon={<Key size={13} color={__C_KEYS} />} label="Keys"     value={__h?.keys ?? null}        sub="all namespaces"
              spark={__key_series} color={__C_KEYS} style={__stagger(1)} />
            <StatCard id="ops"  icon={<Bolt size={13} color={__C_OPS} />} label="Ops / sec" value={__h?.ops_per_sec ?? null} sub={__hit_rate !== null ? `${__hit_rate}% hit rate` : undefined}
              spark={__ops_series} color={__C_OPS} style={__stagger(2)} />
            <StatCard id="lat"  icon={<Pulse2 size={13} color={__C_LAT} />} label="Latency"  value={__h && __h.latency_ms >= 0 ? __h.latency_ms : null} unit="ms"
              sub  ={__h ? `${__h.connected_clients} clients` : undefined}
              spark={__lat_series} color={__C_LAT} style={__stagger(3)} />
          </div>

          <Card className={__enter} style={__stagger(4)}>
            <Card.Content className="p-4 space-y-4">
              {__h && __h.max_memory_mb > 0 ? (
                <div className="flex items-center gap-3">
                  <ProgressBar
                    aria-label="Redis memory used" value={__mem_pct} minValue={0} maxValue={100}
                    className ={cn('flex-1 min-w-0 [&_[data-slot=track]]:h-1.5 [&_[data-slot=track]]:rounded-full [&_[data-slot=track]]:bg-white/[0.06] [&_[data-slot=fill]]:rounded-full [&_[data-slot=fill]]:transition-[width] [&_[data-slot=fill]]:duration-500', __mem_fill)}
                  >
                    <ProgressBar.Track><ProgressBar.Fill /></ProgressBar.Track>
                  </ProgressBar>
                  <span className="shrink-0 text-[13px] tabular-nums text-foreground/85">{__mem_pct}% of {fmt_mem(__h.max_memory_mb)}</span>
                </div>
              ) : (
                <div className="flex items-center justify-between gap-3">
                  <span className="text-[13px] tabular-nums text-foreground/75">Using {fmt_mem(__h?.used_memory_mb ?? 0)}</span>
                  <span className="text-[13px] text-foreground/45">No memory limit set</span>
                </div>
              )}

              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-4">
                <InfoStat label="Persistence" value={__h?.aof_enabled ? 'AOF on' : 'RDB only'} tone={__h?.aof_enabled ? 'ok' : 'warn'} sub={__h ? `saved ${fmt_ago(__h.rdb_last_save_s)}` : undefined} />
                <InfoStat label="Eviction"      value={__h?.eviction_policy ? __cap(__h.eviction_policy) : '—'} tone={__h && __h.eviction_policy.startsWith('allkeys') ? 'warn' : 'muted'} />
                <InfoStat label="Evicted keys"  value={fmt_num(__h?.evicted_keys ?? 0)} tone={(__h?.evicted_keys ?? 0) > 0 ? 'bad' : 'muted'} />
                <InfoStat label="Expired keys"  value={fmt_num(__h?.expired_keys ?? 0)} />
                <InfoStat label="Uptime"        value={fmt_uptime(__h?.uptime_s ?? 0)} />
                <InfoStat label="Fragmentation" value={__h ? `${__h.fragmentation.toFixed(2)}×` : '—'} />
              </div>
            </Card.Content>
          </Card>

        </div>
      )}

      {/* ─ sessions ─ */}
      {tab === 'sessions' && (
        <div key="sessions" className="space-y-4">

          <SubHeader
            title="Sessions in cache"
            right={__s ? <span className="text-[12px] text-foreground/40 tabular-nums">{fmt_num(__s.scanned)} cached{__s.truncated ? ' · scan capped' : ''}</span> : undefined}
          />

          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <StatCard id="act"  icon={<CheckCircle size={13} color={__C_ACT} />}    label="Active"        value={__s?.active ?? null}        tone="ok"   color={__C_ACT} style={__stagger(0)} />
            <StatCard id="pre"  icon={<UserRounded size={13} color={__C_PRE} />}    label="Pre-auth"      value={__s?.preauth ?? null}       tone="warn" color={__C_PRE} style={__stagger(1)} />
            <StatCard id="kick" icon={<DangerTriangle size={13} color="#f43f5e" />} label="Total Kicked"  value={data?.total_kicks ?? null} color="#f43f5e" style={__stagger(2)} />
            <StatCard id="exp"  icon={<ClockCircle size={13} color="#8b5cf6" />}    label="Expiring <30s" value={__s?.expiring_soon ?? null} color="#8b5cf6" style={__stagger(3)} />
          </div>

          {(__s?.expired_lingering ?? 0) > 0 && (
            <div className="flex flex-wrap items-center gap-2 animate-in fade-in duration-300 motion-reduce:animate-none">
              <Chip size="sm" variant="soft" color="warning">{fmt_num(__s?.expired_lingering ?? 0)} expired-lingering</Chip>
            </div>
          )}

          {__s && __s.by_project.length > 0 && (
            <div className={cn('space-y-3', __enter)} style={__stagger(5)}>
              <SubHeader title="By project" />
              <Card className="overflow-hidden">
                <Card.Content className="p-0">
                  <Table>
                    <Table.ScrollContainer>
                      <Table.Content aria-label="Sessions by project" className="min-w-[420px]">
                      <Table.Header>
                        <Table.Column id="project" isRowHeader>Project</Table.Column>
                        <Table.Column id="active">Active</Table.Column>
                        <Table.Column id="preauth">Pre-auth</Table.Column>
                        <Table.Column id="total">Total</Table.Column>
                      </Table.Header>
                      <Table.Body>
                        {__s.by_project.map((p, i) => (
                          <Table.Row id={`${p.project_id}-${i}`} key={`${p.project_id}-${i}`}>
                            <Table.Cell><span className="text-[12px] text-foreground/75">{p.project_id === 'unknown' ? 'unknown' : `${p.project_id.slice(0, 12)}…`}</span></Table.Cell>
                            <Table.Cell><span className="tabular-nums text-emerald-400/90">{fmt_num(p.active)}</span></Table.Cell>
                            <Table.Cell><span className="tabular-nums text-amber-400/80">{fmt_num(p.preauth)}</span></Table.Cell>
                            <Table.Cell><span className="tabular-nums text-foreground/70">{fmt_num(p.active + p.preauth)}</span></Table.Cell>
                          </Table.Row>
                        ))}
                      </Table.Body>
                    </Table.Content>
                  </Table.ScrollContainer>
                </Table>
              </Card.Content>
              </Card>
            </div>
          )}

          <SessionTable
            title="Heartbeat — WebSocket"
            count={__s?.ws_active ?? 0}
            rows ={__ws_rows}
            style={__stagger(6)}
          />

          <SessionTable
            title="Heartbeat — HTTP"
            count={__s?.http_active ?? 0}
            rows ={__http_rows}
            style={__stagger(7)}
          />

          <div className={cn('space-y-3', __enter)} style={__stagger(8)}>
            <SubHeader title="Heartbeat Errors" right={<span className="text-[12px] text-foreground/40 tabular-nums">{fmt_num(__errs.length)}</span>} />
            <Card className="overflow-hidden">
              <Card.Content className="p-0">
                <ScrollShadow className="max-h-[340px]">
                  <Table>
                    <Table.ScrollContainer>
                      <Table.Content aria-label="Heartbeat errors" className="min-w-[460px]">
                        <Table.Header>
                          <Table.Column id="when" isRowHeader>When</Table.Column>
                          <Table.Column id="reason">Reason</Table.Column>
                          <Table.Column id="sess">Session</Table.Column>
                        </Table.Header>
                        <Table.Body>
                          {__errs.map((e, i) => (
                            <Table.Row id={`${e.ts}-${i}`} key={`${e.ts}-${i}`}>
                              <Table.Cell><span className="text-[12px] text-foreground/55 tabular-nums">{fmt_when(e.ts)}</span></Table.Cell>
                              <Table.Cell><Chip size="sm" variant="soft" color="danger">{__pretty(e.reason)}</Chip></Table.Cell>
                              <Table.Cell><span className="text-[11px] text-foreground/40">{e.session ? `${e.session}…` : '—'}</span></Table.Cell>
                            </Table.Row>
                          ))}
                        </Table.Body>
                      </Table.Content>
                    </Table.ScrollContainer>
                  </Table>
                </ScrollShadow>
                {__errs.length === 0 && (
                  <p className="px-4 py-8 text-center text-[13px] text-foreground/40">No heartbeat errors recorded.</p>
                )}
              </Card.Content>
            </Card>
          </div>

        </div>
      )}

      {/* ─ keyspace ─ */}
      {tab === 'keyspace' && (
        <div key="keyspace" className="space-y-4">

          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <StatCard id="ktot"  icon={<Database size={13} color={__C_KEYS} />} label="Total keys"  value={__k?.total ?? null}            color={__C_KEYS} style={__stagger(0)} />
            <StatCard id="ksess" icon={<ServerSquare size={13} color={__C_MEM} />} label="Sessions" value={(__s?.active ?? 0) + (__s?.preauth ?? 0)} color={__C_MEM} style={__stagger(1)} />
            <StatCard id="kmem"  icon={<Bolt size={13} color={__C_OPS} />} label="Used memory"  value={__h?.used_memory_mb ?? null} unit="MB" decimals={1} color={__C_OPS} style={__stagger(2)} />
            <StatCard id="kfrag" icon={<Pulse2 size={13} color={__C_LAT} />} label="Fragmentation" value={__h?.fragmentation ?? null} unit="×" decimals={2} color={__C_LAT} style={__stagger(3)} />
          </div>

          <div className={cn('space-y-3', __enter)} style={__stagger(4)}>
            <SubHeader
              title="Keys by namespace"
              right={__k ? <span className="text-[12px] text-foreground/40 tabular-nums">{fmt_bytes(__k.total_bytes)} · {fmt_num(__k.scanned)} scanned</span> : undefined}
            />
            <Card className="overflow-hidden">
              <Card.Content className="p-0">
                <div className="p-1.5">
                  {__ks_tree.folders.map(f => {
                    const __open = !ks_closed.has(f.folder)
                    return (
                      <div key={f.folder}>
                        <button
                          type   ="button"
                          onClick={() => __ks_toggle(f.folder)}
                          className="group flex w-full items-center gap-2.5 px-2.5 py-2.5 rounded-lg text-left transition-[background-color,transform] duration-150 ease-out hover:bg-white/[0.04] active:scale-[0.99]"
                        >
                          <span className="text-foreground/30 transition-transform duration-200 ease-out" style={{ transform: __open ? 'rotate(0deg)' : 'rotate(-90deg)' }}>
                            <AltArrowDown size={14} weight="Bold" />
                          </span>
                          {__open
                            ? <FolderOpen size={18} color="#8b8bf5" weight="Bold" />
                            : <Folder     size={18} color="#8b8bf5" weight="Bold" />}
                          <span className="flex-1 truncate text-[13px] text-foreground/85">{f.label}</span>
                          <span className="w-16 shrink-0 text-right text-[12px] tabular-nums text-foreground/35">{fmt_num(f.count)} keys</span>
                          <span className="w-20 shrink-0 text-right text-[13px] tabular-nums text-foreground/55">{fmt_bytes(f.bytes)}</span>
                        </button>

                        {/* - Emil: grid-rows 0fr↔1fr animates open AND close smoothly without measuring height. - */}
                        <div className="grid transition-[grid-template-rows] duration-300 ease-out motion-reduce:transition-none" style={{ gridTemplateRows: __open ? '1fr' : '0fr' }}>
                          <div className="overflow-hidden">
                            <div className="pt-0.5">
                              {f.children.map(c => (
                                <div key={c.name} className="flex items-center gap-2.5 py-2 pr-2.5 pl-10 rounded-lg transition-colors duration-150 hover:bg-white/[0.03]">
                                  <DocumentText size={16} color="rgba(255,255,255,0.4)" weight="Bold" />
                                  <span className="flex-1 truncate text-[13px] text-foreground/65">{c.label}</span>
                                  <span className="w-16 shrink-0 text-right text-[12px] tabular-nums text-foreground/30">{fmt_num(c.count)} keys</span>
                                  <span className="w-20 shrink-0 text-right text-[13px] tabular-nums text-foreground/45">{fmt_bytes(c.bytes)}</span>
                                </div>
                              ))}
                            </div>
                          </div>
                        </div>
                      </div>
                    )
                  })}

                  {__ks_tree.standalone.map(c => (
                    <div key={c.name} className="flex items-center gap-2.5 px-2.5 py-2.5 rounded-lg transition-colors duration-150 hover:bg-white/[0.03]">
                      <DocumentText size={18} color="rgba(255,255,255,0.4)" weight="Bold" />
                      <span className="flex-1 truncate text-[13px] text-foreground/85">{c.label}</span>
                      <span className="w-16 shrink-0 text-right text-[12px] tabular-nums text-foreground/35">{fmt_num(c.count)} keys</span>
                      <span className="w-20 shrink-0 text-right text-[13px] tabular-nums text-foreground/55">{fmt_bytes(c.bytes)}</span>
                    </div>
                  ))}

                  {__k && __k.buckets.length === 0 && (
                    <p className="py-8 text-center text-[13px] text-foreground/40">No keys.</p>
                  )}
                </div>
              </Card.Content>
            </Card>
          </div>

        </div>
      )}

      {/* ─ flow ─ */}
      {tab === 'flow' && (
        <div key="flow" className={cn('space-y-3', __enter)}>
          <SubHeader title="Redis cache flow" right={<span className="text-[12px] text-foreground/40">read · write · lifecycle</span>} />
          <RedisFlow
            used_mb     ={__h?.used_memory_mb ?? null}
            keys        ={__h?.keys ?? null}
            policy      ={__h?.eviction_policy ?? null}
            aof         ={__h?.aof_enabled ?? null}
            ttl_extend_s={180}
            active      ={__s?.active ?? null}
            preauth     ={__s?.preauth ?? null}
            ws_active   ={__s?.ws_active ?? null}
            http_active ={__s?.http_active ?? null}
          />
        </div>
      )}

    </div>
  )

}
