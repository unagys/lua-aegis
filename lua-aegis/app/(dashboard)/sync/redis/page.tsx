'use client'

// - operator Redis tab. live (4s poll) view of the session-cache Redis: health snapshot (memory /     - \\
// - keys / persistence / eviction) + a SCAN-based session breakdown (active / preauth / kick-pending / - \\
// - expiring) and a live session list for debugging. data from GET /api/v3/system/redis (operator-     - \\
// - gated server-side → 403 renders the forbidden screen). mirrors the System tab patterns.            - \\

import { useCallback, useEffect, useState } from 'react'
import { Card }         from '@hui-component/card'
import { Chip }         from '@hui-component/chip'
import { Table }        from '@hui-component/table'
import { ProgressBar }  from '@hui-component/progress'
import { ScrollShadow } from '@hui-component/scroll-shadow'
import {
  ServerSquare, Bolt, Pulse2,
  UserRounded, DangerTriangle, CheckCircle,
  Database, ClockCircle, Key,
}                       from '@solar-icons/react'
import { cn }           from '@/lib/utils'

// !!! response shape — mirrors v3.system_redis.controller.ts (kept local so this client bundle never  - \\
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
  username    : string | null
  executor    : string | null
  protocol    : string | null
  started     : boolean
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
  v8               : number
  v9               : number
  by_project       : { project_id: string; active: number; preauth: number }[]
  sample           : session_sample[]
}

interface redis_payload { health: redis_health; sessions: redis_sessions }

const __POLL_MS = 4000

const __C_MEM  = '#3b82f6'
const __C_KEYS = '#8b5cf6'
const __C_OPS  = '#10b981'
const __C_LAT  = '#f59e0b'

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

// !!! local presentational components (match System tab visual language) !!! \\

function SectionHeader({ icon, title, right }: { icon: React.ReactNode; title: string; right?: React.ReactNode }) {

  return (
    <div className="flex items-center justify-between gap-3">
      <span className="flex items-center gap-2 text-[18px] font-medium text-foreground">{icon}{title}</span>
      {right}
    </div>
  )

}

function StatCard({ icon, label, value, unit, sub, tone }: {
  icon  : React.ReactNode
  label : string
  value : string
  unit ?: string
  sub  ?: string
  tone ?: 'ok' | 'warn' | 'bad' | 'default'
}) {

  const __tone = tone === 'ok' ? 'text-emerald-400'
    : tone === 'warn' ? 'text-amber-400'
    : tone === 'bad' ? 'text-rose-400'
    : 'text-foreground'

  return (
    <Card className="relative overflow-hidden">
      <Card.Content className="p-0">
        <div className="flex flex-col gap-1.5 px-3.5 pt-3 pb-3">
          <span className="flex items-center gap-1.5 text-[12px] text-foreground/40 min-w-0">
            {icon}<span className="truncate">{label}</span>
          </span>
          <span className="flex items-baseline gap-1 whitespace-nowrap">
            <span className={cn('text-[1.9rem] font-medium tracking-tight leading-none tabular-nums', __tone)}>{value}</span>
            {unit && <span className="text-[13px] text-foreground/40">{unit}</span>}
          </span>
          {sub && <span className="text-[11px] text-foreground/35 tabular-nums">{sub}</span>}
        </div>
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

export default function RedisPage() {

  const [forbidden, set_forbidden] = useState(false)
  const [error,     set_error]     = useState<string | null>(null)
  const [data,      set_data]      = useState<redis_payload | null>(null)

  const load = useCallback(async () => {

    try {
      const res = await fetch('/api/v3/system/redis', { credentials: 'include', cache: 'no-store' })
      if (res.status === 403) { set_forbidden(true); return }
      const json = await res.json() as { success?: boolean; data?: redis_payload; error?: string }
      if (!res.ok || !json.success || !json.data) { set_error(json.error ?? 'Failed to load'); return }
      set_data(json.data)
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

  return (
    <div className="space-y-6">

      <SectionHeader
        icon ={<ServerSquare size={18} color="rgba(255,255,255,0.5)" weight="Bold" />}
        title="Redis"
        right={
          __h
            ? <Chip size="sm" variant="soft" color={!__h.enabled ? 'default' : __h.status === 'ok' ? 'success' : 'danger'}>
                {!__h.enabled ? 'disabled' : __h.status === 'ok' ? `connected · v${__h.version}` : 'error'}
              </Chip>
            : null
        }
      />

      {error && <p className="text-[13px] text-rose-400">{error}</p>}

      {__h && !__h.enabled && (
        <p className="text-[13px] text-foreground/50">Redis is not configured — the app is running on the Postgres fallback path.</p>
      )}

      {/* health stat cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <StatCard
          icon ={<ServerSquare size={13} color={__C_MEM} />} label="Memory"
          value={fmt_mem(__h?.used_memory_mb ?? 0)}
          sub  ={__h && __h.max_memory_mb > 0 ? `of ${fmt_mem(__h.max_memory_mb)} · peak ${fmt_mem(__h.peak_memory_mb)}` : `peak ${fmt_mem(__h?.peak_memory_mb ?? 0)} · no ceiling`}
        />
        <StatCard
          icon ={<Key size={13} color={__C_KEYS} />} label="Keys"
          value={fmt_num(__h?.keys ?? 0)} sub="all namespaces"
        />
        <StatCard
          icon ={<Bolt size={13} color={__C_OPS} />} label="Ops / sec"
          value={fmt_num(__h?.ops_per_sec ?? 0)} sub={__hit_rate !== null ? `${__hit_rate}% hit rate` : undefined}
        />
        <StatCard
          icon ={<Pulse2 size={13} color={__C_LAT} />} label="Latency"
          value={__h && __h.latency_ms >= 0 ? String(__h.latency_ms) : '—'} unit={__h && __h.latency_ms >= 0 ? 'ms' : undefined}
          sub  ={__h ? `${__h.connected_clients} clients` : undefined}
        />
      </div>

      {/* memory bar + persistence / eviction detail */}
      <Card>
        <Card.Content className="p-4 space-y-4">
          <div className="flex items-center gap-3">
            <ProgressBar
              aria-label="Redis memory used"
              value    ={__mem_pct}
              minValue ={0}
              maxValue ={100}
              className ={cn(
                'flex-1 min-w-0 [&_[data-slot=track]]:h-1.5 [&_[data-slot=track]]:rounded-full [&_[data-slot=track]]:bg-white/[0.06] [&_[data-slot=fill]]:rounded-full',
                __mem_fill,
              )}
            >
              <ProgressBar.Track><ProgressBar.Fill /></ProgressBar.Track>
            </ProgressBar>
            <span className="shrink-0 text-[13px] tabular-nums text-foreground/85">
              {__h && __h.max_memory_mb > 0 ? `${__mem_pct}% of ${fmt_mem(__h.max_memory_mb)}` : 'no ceiling'}
            </span>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-4">
            <InfoStat
              label="Persistence"
              value={__h?.aof_enabled ? 'AOF on' : 'RDB only'}
              tone ={__h?.aof_enabled ? 'ok' : 'warn'}
              sub  ={__h ? `saved ${fmt_ago(__h.rdb_last_save_s)}` : undefined}
            />
            <InfoStat
              label="Eviction"
              value={__h?.eviction_policy || '—'}
              tone ={__h && __h.eviction_policy.startsWith('allkeys') ? 'warn' : 'muted'}
            />
            <InfoStat label="Evicted keys" value={fmt_num(__h?.evicted_keys ?? 0)} tone={(__h?.evicted_keys ?? 0) > 0 ? 'bad' : 'muted'} />
            <InfoStat label="Expired keys" value={fmt_num(__h?.expired_keys ?? 0)} />
            <InfoStat label="Uptime"       value={fmt_uptime(__h?.uptime_s ?? 0)} />
            <InfoStat label="Fragmentation" value={__h ? `${__h.fragmentation.toFixed(2)}×` : '—'} />
          </div>
        </Card.Content>
      </Card>

      {/* session breakdown */}
      <SectionHeader
        icon ={<Database size={18} color="rgba(255,255,255,0.5)" weight="Bold" />}
        title="Sessions"
        right={
          __s
            ? <span className="text-[12px] text-foreground/40 tabular-nums">
                {fmt_num(__s.scanned)} cached{__s.truncated ? ` (capped — scan truncated)` : ''}
              </span>
            : null
        }
      />

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <StatCard icon={<CheckCircle  size={13} color="#10b981" />} label="Active"        value={fmt_num(__s?.active ?? 0)}        sub="started · alive"      tone="ok"   />
        <StatCard icon={<UserRounded  size={13} color="#f59e0b" />} label="Pre-auth"      value={fmt_num(__s?.preauth ?? 0)}       sub="init, not started yet" tone="warn" />
        <StatCard icon={<DangerTriangle size={13} color="#f43f5e" />} label="Kick-pending" value={fmt_num(__s?.kick_pending ?? 0)}  sub="scheduled shutdown"   tone={(__s?.kick_pending ?? 0) > 0 ? 'bad' : 'default'} />
        <StatCard icon={<ClockCircle  size={13} color="#8b5cf6" />} label="Expiring <30s" value={fmt_num(__s?.expiring_soon ?? 0)} sub="no recent heartbeat"  />
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Chip size="sm" variant="soft" color="default">v9 · {fmt_num(__s?.v9 ?? 0)}</Chip>
        <Chip size="sm" variant="soft" color="default">v8 · {fmt_num(__s?.v8 ?? 0)}</Chip>
        {(__s?.expired_lingering ?? 0) > 0 && (
          <Chip size="sm" variant="soft" color="warning">{fmt_num(__s?.expired_lingering ?? 0)} expired-lingering</Chip>
        )}
      </div>

      {/* per-project breakdown */}
      {__s && __s.by_project.length > 0 && (
        <Card>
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
                        <Table.Cell><span className="font-mono text-[12px] text-foreground/75">{p.project_id === 'unknown' ? 'unknown' : `${p.project_id.slice(0, 12)}…`}</span></Table.Cell>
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
      )}

      {/* live session list */}
      <Card>
        <Card.Content className="p-0">
          <ScrollShadow className="max-h-[460px]">
            <Table>
              <Table.ScrollContainer>
                <Table.Content aria-label="Live sessions" className="min-w-[720px]">
                  <Table.Header>
                    <Table.Column id="sid" isRowHeader>Session</Table.Column>
                    <Table.Column id="user">User</Table.Column>
                    <Table.Column id="exec">Executor</Table.Column>
                    <Table.Column id="proto">Proto</Table.Column>
                    <Table.Column id="state">State</Table.Column>
                    <Table.Column id="exp">Expires in</Table.Column>
                    <Table.Column id="proj">Project</Table.Column>
                  </Table.Header>
                  <Table.Body>
                    {(__s?.sample ?? []).map((r, i) => (
                      <Table.Row id={`${r.session_id}-${i}`} key={`${r.session_id}-${i}`}>
                        <Table.Cell><span className="font-mono text-[12px] text-foreground/70">{r.session_id}…</span></Table.Cell>
                        <Table.Cell><span className="text-[12px] text-foreground/75">{r.username ?? <span className="text-foreground/25">—</span>}</span></Table.Cell>
                        <Table.Cell><span className="text-[12px] text-foreground/55">{r.executor ?? <span className="text-foreground/25">—</span>}</span></Table.Cell>
                        <Table.Cell><span className="font-mono text-[11px] text-foreground/45">{r.protocol ?? '—'}</span></Table.Cell>
                        <Table.Cell>
                          {r.kick_pending
                            ? <Chip size="sm" variant="soft" color="danger">kick</Chip>
                            : r.started
                              ? <Chip size="sm" variant="soft" color="success">active</Chip>
                              : <Chip size="sm" variant="soft" color="warning">pre-auth</Chip>}
                        </Table.Cell>
                        <Table.Cell>
                          <span className={cn('tabular-nums text-[12px]', r.expires_in_s <= 30 ? 'text-amber-400/90' : 'text-foreground/55')}>
                            {fmt_secs(r.expires_in_s)}
                          </span>
                        </Table.Cell>
                        <Table.Cell><span className="font-mono text-[11px] text-foreground/40">{r.project_id ? `${r.project_id.slice(0, 8)}…` : '—'}</span></Table.Cell>
                      </Table.Row>
                    ))}
                  </Table.Body>
                </Table.Content>
              </Table.ScrollContainer>
            </Table>
          </ScrollShadow>
          {__s && __s.sample.length === 0 && (
            <p className="px-4 py-8 text-center text-[13px] text-foreground/40">No cached sessions right now.</p>
          )}
        </Card.Content>
      </Card>

    </div>
  )

}
