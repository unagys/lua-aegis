'use client'

import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Chip }                          from '@hui-component/chip'
import { Button }                        from '@hui-component/button'
import { Accordion }                     from '@hui-component/accordion'
import { Table }                         from '@hui-component/table'
import { AppModal, useOverlayState }     from '@hui-component/modal'
import { History, DangerTriangle, Forbidden } from '@solar-icons/react'
import { use_pagination, LogPagination } from './_pagination'

// - operator dashboard. THREE separate sections, each live via WebSocket (/ws/exec-logs, messages      - \\
// - tagged kind: exec|error|kick) with a 3s poll fallback:                                              - \\
// -   1. Executor fingerprint logs — every /init attempt, grouped per executor (Accordion → Table).     - \\
// -   2. Error logs (loader)       — the full flat v9 failure stream (technical reason codes).          - \\
// -   3. Kick logs                 — only REAL Aegis kick cards the player saw (key/hwid/expired/tamper). - \\
// - tables paginate at >100 rows; raw reason codes render as friendly chips via __code_meta.            - \\

interface exec_entry {
  ts                  : number
  executor            : string
  outcome             : 'ok' | 'fail'
  code               ?: string
  reason             ?: string
  hwid_hash          ?: string
  discord_id         ?: string | null
  script_name        ?: string
  unregistered_header?: string
  script_id          ?: string
  ip_hash            ?: string
  loader_version     ?: number
}

interface loader_error_entry {
  ts          : number
  endpoint    : string
  reason      : string
  ip_hash    ?: string
  hwid_hash  ?: string
  prev_hwid_hash?: string
  new_hwid_hash ?: string
  session_id ?: string
  key_prefix ?: string
  script_uuid?: string
  detail     ?: string
}

interface loader_kick_entry {
  ts          : number
  kind        : 'kick' | 'tamper'
  message     : string
  reason      : string
  endpoint    : string
  ip_hash    ?: string
  hwid_hash  ?: string
  prev_hwid_hash?: string
  new_hwid_hash ?: string
  session_id ?: string
  discord_id ?: string | null
  key_prefix ?: string
  script_uuid?: string
  detail     ?: string
}

const __POLL_MS = 3000
const __CAP     = 1000          // - client-side cap (mirrors the server LTRIM) - \\

type chip_color = 'success' | 'danger' | 'warning' | 'default'

// - raw v9 reason/code → friendly chip label + color. tamper:* collapses to one "Tamper" chip. - \\
const __CODE_LABELS: Record<string, { label: string; color: chip_color }> = {
  hwid_mismatch    : { label: 'HWID',            color: 'danger'  },
  key_invalid      : { label: 'Invalid Key',     color: 'danger'  },
  key_banned       : { label: 'Banned',          color: 'danger'  },
  key_expired      : { label: 'Expired',         color: 'warning' },
  outdated_loader  : { label: 'Outdated',        color: 'warning' },
  session_expired  : { label: 'Session Expired', color: 'warning' },
  session_not_found: { label: 'No Session',      color: 'default' },
  script_inactive  : { label: 'Disabled',        color: 'warning' },
  envelope_sig     : { label: 'Bad Signature',   color: 'danger'  },
  envelope_parse   : { label: 'Bad Envelope',    color: 'danger'  },
  envelope_stale   : { label: 'Clock Skew',      color: 'warning' },
  envelope_future  : { label: 'Clock Skew',      color: 'warning' },
  nonce_replay     : { label: 'Replay',          color: 'warning' },
  schema           : { label: 'Bad Request',     color: 'default' },
  rate_limit       : { label: 'Rate Limited',    color: 'warning' },
  rate_limit_key   : { label: 'Rate Limited',    color: 'warning' },
  ip_roamed        : { label: 'IP Roamed',       color: 'default' },
  binding_mismatch : { label: 'Binding',         color: 'default' },
  binding_unbound  : { label: 'Unbound',         color: 'default' },
  unknown          : { label: 'Unknown',         color: 'default' },
}

function __code_meta(code: string | null | undefined): { label: string; color: chip_color } {

  if (!code) return { label: 'Unknown', color: 'default' }
  if (code.startsWith('tamper:')) return { label: 'Tamper', color: 'danger' }
  return __CODE_LABELS[code] ?? { label: code, color: 'default' }

}

function fmt_ts(ms: number): string {

  try { return new Date(ms).toLocaleString() } catch { return String(ms) }

}

function trunc(s: string | null | undefined, n: number): string {

  if (!s) return '—'
  return s.length > n ? s.slice(0, n) + '…' : s

}

// - dashboard-style section heading (icon + base title), one per section. - \\
function SectionHeader({ icon, title, count }: { icon: React.ReactNode; title: string; count?: number }) {

  return (
    <div className="flex items-center gap-2.5">
      {icon}
      <span className="text-base font-medium text-white/80" style={{ letterSpacing: '-0.3px' }}>{title}</span>
      {typeof count === 'number' && <Chip size="sm" variant="soft" className="ml-1">{count}</Chip>}
    </div>
  )

}

// ───────── exec group table (one per executor, own pagination) ───────── \\
// - memo'd: live WS pushes to a sibling stream (errors/kicks) shouldn't re-slice this table. - \\
const ExecGroupTable = memo(function ExecGroupTable({ entries, onSelect }: { entries: exec_entry[]; onSelect: (e: exec_entry) => void }) {

  const pg = use_pagination(entries)

  return (
    <Table>
      <Table.ScrollContainer>
        <Table.Content aria-label="Executor executions" className="min-w-[800px] whitespace-nowrap">
          <Table.Header>
            <Table.Column id="status" isRowHeader>Status</Table.Column>
            <Table.Column id="date">Date</Table.Column>
            <Table.Column id="discord">Discord ID</Table.Column>
            <Table.Column id="script">Script Name</Table.Column>
            <Table.Column id="hwid">HWID</Table.Column>
            <Table.Column id="lv">Loader</Table.Column>
            <Table.Column id="actions">{''}</Table.Column>
          </Table.Header>
          <Table.Body>
            {pg.page_rows.map((e, i) => {
              const __meta = e.outcome === 'ok' ? { label: 'Success', color: 'success' as chip_color } : __code_meta(e.code)
              return (
                <Table.Row id={`${e.ts}-${i}`} key={`${e.ts}-${i}`}>
                  <Table.Cell>
                    <span className="inline-flex items-center gap-1.5">
                      <Chip size="sm" variant="soft" color={__meta.color}>{__meta.label}</Chip>
                      {e.unregistered_header && (
                        <span className="font-mono text-[10px] text-amber-300/70">{e.unregistered_header}</span>
                      )}
                    </span>
                  </Table.Cell>
                  <Table.Cell><span className="tabular-nums text-foreground/55">{fmt_ts(e.ts)}</span></Table.Cell>
                  <Table.Cell><span className="font-mono text-foreground/55">{e.discord_id || '—'}</span></Table.Cell>
                  <Table.Cell><span className="text-foreground/70">{e.script_name || '—'}</span></Table.Cell>
                  <Table.Cell><span className="font-mono text-foreground/40">{trunc(e.hwid_hash, 12)}</span></Table.Cell>
                  <Table.Cell><span className="tabular-nums text-foreground/40">{e.loader_version ?? '—'}</span></Table.Cell>
                  <Table.Cell><Button size="sm" variant="ghost" onPress={() => onSelect(e)}>Details</Button></Table.Cell>
                </Table.Row>
              )
            })}
          </Table.Body>
        </Table.Content>
      </Table.ScrollContainer>
      <LogPagination state={pg} />
    </Table>
  )

})

// ───────── error logs table (flat, own pagination) ───────── \\
const ErrorTable = memo(function ErrorTable({ rows, onSelect }: { rows: loader_error_entry[]; onSelect: (e: loader_error_entry) => void }) {

  const pg = use_pagination(rows)

  return (
    <Table>
      <Table.ScrollContainer>
        <Table.Content aria-label="Loader error logs" className="min-w-[760px] whitespace-nowrap">
          <Table.Header>
            <Table.Column id="reason" isRowHeader>Reason</Table.Column>
            <Table.Column id="date">Date</Table.Column>
            <Table.Column id="endpoint">Endpoint</Table.Column>
            <Table.Column id="hwid">HWID</Table.Column>
            <Table.Column id="ip">IP</Table.Column>
            <Table.Column id="session">Session</Table.Column>
            <Table.Column id="actions">{''}</Table.Column>
          </Table.Header>
          <Table.Body>
            {pg.page_rows.map((e, i) => {
              const __meta = __code_meta(e.reason)
              return (
                <Table.Row id={`${e.ts}-${i}`} key={`${e.ts}-${i}`}>
                  <Table.Cell><Chip size="sm" variant="soft" color={__meta.color}>{__meta.label}</Chip></Table.Cell>
                  <Table.Cell><span className="tabular-nums text-foreground/55">{fmt_ts(e.ts)}</span></Table.Cell>
                  <Table.Cell><span className="font-mono text-foreground/55">{e.endpoint.replace('v9.', '')}</span></Table.Cell>
                  <Table.Cell><span className="font-mono text-foreground/40">{trunc(e.hwid_hash, 12)}</span></Table.Cell>
                  <Table.Cell><span className="font-mono text-foreground/40">{trunc(e.ip_hash, 8)}</span></Table.Cell>
                  <Table.Cell><span className="font-mono text-foreground/40">{trunc(e.session_id, 8)}</span></Table.Cell>
                  <Table.Cell><Button size="sm" variant="ghost" onPress={() => onSelect(e)}>Details</Button></Table.Cell>
                </Table.Row>
              )
            })}
          </Table.Body>
        </Table.Content>
      </Table.ScrollContainer>
      <LogPagination state={pg} />
    </Table>
  )

})

// ───────── kick logs table (flat, own pagination) ───────── \\
const KickTable = memo(function KickTable({ rows, onSelect }: { rows: loader_kick_entry[]; onSelect: (e: loader_kick_entry) => void }) {

  const pg = use_pagination(rows)

  return (
    <Table>
      <Table.ScrollContainer>
        <Table.Content aria-label="Loader kick logs" className="min-w-[820px] whitespace-nowrap">
          <Table.Header>
            <Table.Column id="message" isRowHeader>Message</Table.Column>
            <Table.Column id="reason">Reason</Table.Column>
            <Table.Column id="date">Date</Table.Column>
            <Table.Column id="discord">Discord ID</Table.Column>
            <Table.Column id="hwid">HWID</Table.Column>
            <Table.Column id="session">Session</Table.Column>
            <Table.Column id="actions">{''}</Table.Column>
          </Table.Header>
          <Table.Body>
            {pg.page_rows.map((e, i) => {
              const __meta = __code_meta(e.reason)
              return (
                <Table.Row id={`${e.ts}-${i}`} key={`${e.ts}-${i}`}>
                  <Table.Cell><span className="text-foreground/80">{e.message}</span></Table.Cell>
                  <Table.Cell><Chip size="sm" variant="soft" color={__meta.color}>{__meta.label}</Chip></Table.Cell>
                  <Table.Cell><span className="tabular-nums text-foreground/55">{fmt_ts(e.ts)}</span></Table.Cell>
                  <Table.Cell><span className="font-mono text-foreground/55">{e.discord_id || '—'}</span></Table.Cell>
                  <Table.Cell><span className="font-mono text-foreground/40">{trunc(e.hwid_hash, 12)}</span></Table.Cell>
                  <Table.Cell><span className="font-mono text-foreground/40">{trunc(e.session_id, 8)}</span></Table.Cell>
                  <Table.Cell><Button size="sm" variant="ghost" onPress={() => onSelect(e)}>Details</Button></Table.Cell>
                </Table.Row>
              )
            })}
          </Table.Body>
        </Table.Content>
      </Table.ScrollContainer>
      <LogPagination state={pg} />
    </Table>
  )

})

// - shared key/value modal body — filters out empty fields. - \\
function DetailRows({ rows }: { rows: [string, unknown][] }) {

  return (
    <div className="grid grid-cols-[140px_1fr] gap-x-4 gap-y-2 text-[13px]">
      {rows
        .filter(([, v]) => v !== undefined && v !== null && v !== '')
        .map(([k, v]) => (
          <div key={k} className="contents">
            <span className="text-foreground/40">{k}</span>
            <span className="font-mono text-foreground/80 break-all">{String(v)}</span>
          </div>
        ))}
    </div>
  )

}

export default function ExecFingerprintLogsPage() {

  const [groups,    set_groups]    = useState<Record<string, exec_entry[]>>({})
  const [errors,    set_errors]    = useState<loader_error_entry[]>([])
  const [kicks,     set_kicks]     = useState<loader_kick_entry[]>([])
  const [error,     set_error]     = useState<string | null>(null)
  const [forbidden, set_forbidden] = useState(false)
  const [selected,  set_selected]  = useState<exec_entry | null>(null)
  const [sel_err,   set_sel_err]   = useState<loader_error_entry | null>(null)
  const [sel_kick,  set_sel_kick]  = useState<loader_kick_entry | null>(null)
  const __modal      = useOverlayState()
  const __err_modal  = useOverlayState()
  const __kick_modal = useOverlayState()
  const __poll_ref   = useRef<ReturnType<typeof setInterval> | null>(null)

  const load = useCallback(async () => {

    try {
      const res = await fetch('/api/v3/sync/executor-fingerprinting/logs', { credentials: 'include', cache: 'no-store' })
      if (res.status === 403) { set_forbidden(true); return }
      const json = await res.json() as {
        success?: boolean
        data?   : { groups?: Record<string, exec_entry[]>; errors?: loader_error_entry[]; kicks?: loader_kick_entry[] }
        error?  : string
      }
      if (!res.ok || !json.success || !json.data) { set_error(json.error ?? 'Failed to load'); return }
      set_groups(json.data.groups ?? {})
      set_errors(json.data.errors ?? [])
      set_kicks(json.data.kicks ?? [])
      set_error(null)
    } catch {
      set_error('Network error')
    }

  }, [])

  const push_entry = useCallback((e: exec_entry) => {

    const __key = e.executor || 'no-fingerprint'
    set_groups(prev => ({ ...prev, [__key]: [e, ...(prev[__key] ?? [])].slice(0, __CAP) }))

  }, [])

  const push_error = useCallback((e: loader_error_entry) => {

    set_errors(prev => [e, ...prev].slice(0, __CAP))

  }, [])

  const push_kick = useCallback((e: loader_kick_entry) => {

    set_kicks(prev => [e, ...prev].slice(0, __CAP))

  }, [])

  const stop_poll = useCallback(() => {

    if (__poll_ref.current) { clearInterval(__poll_ref.current); __poll_ref.current = null }

  }, [])

  const start_poll = useCallback(() => {

    if (__poll_ref.current) return
    __poll_ref.current = setInterval(() => void load(), __POLL_MS)

  }, [load])

  useEffect(() => {

    void load()                                         // - initial snapshot - \\

    let __closed = false
    let __ws: WebSocket | null = null
    try {
      const __proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:'
      __ws = new WebSocket(`${__proto}//${window.location.host}/ws/exec-logs`)
      __ws.onmessage = ev => {
        try {
          const __msg = JSON.parse(ev.data as string) as { kind?: string; entry?: unknown }
          if (__msg.kind === 'exec'  && __msg.entry) push_entry(__msg.entry as exec_entry)
          if (__msg.kind === 'error' && __msg.entry) push_error(__msg.entry as loader_error_entry)
          if (__msg.kind === 'kick'  && __msg.entry) push_kick(__msg.entry as loader_kick_entry)
        } catch { /* drop */ }
      }
      __ws.onopen    = () => stop_poll()
      __ws.onclose   = () => { if (!__closed) start_poll() }
      __ws.onerror   = () => { try { __ws?.close() } catch { /* */ } }
    } catch {
      start_poll()
    }

    return () => {
      __closed = true
      stop_poll()
      try { __ws?.close() } catch { /* */ }
    }

  }, [load, push_entry, push_error, push_kick, start_poll, stop_poll])

  const open_exec = useCallback((e: exec_entry)         => { set_selected(e); __modal.open() },      [__modal])
  const open_err  = useCallback((e: loader_error_entry) => { set_sel_err(e);  __err_modal.open() },  [__err_modal])
  const open_kick = useCallback((e: loader_kick_entry)  => { set_sel_kick(e); __kick_modal.open() }, [__kick_modal])

  const group_list = useMemo(() => Object.entries(groups)
    .map(([header, entries]) => ({ header, entries }))
    .filter(g => g.entries.length > 0)
    .sort((a, b) => a.header.localeCompare(b.header)),
  [groups])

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

  return (
    <div className="space-y-8">

      {error && <p className="text-[13px] text-rose-400">{error}</p>}

      {/* ───────── SECTION 1: executor fingerprint logs ───────── */}
      <section className="space-y-4">
        <SectionHeader
          icon ={<History size={18} color="rgba(255,255,255,0.5)" />}
          title="Executor fingerprint logs"
        />
        {group_list.length === 0 ? (
          <p className="py-8 text-center text-[14px] text-foreground/40">No executions logged yet.</p>
        ) : (
          <Accordion variant="surface">
            {group_list.map(g => (
              <Accordion.Item key={g.header} id={g.header}>
                <Accordion.Heading>
                  <Accordion.Trigger>
                    <span className="font-mono text-[13px] text-foreground/85">{g.header}</span>
                    <Chip size="sm" variant="soft" className="ml-2">{g.entries.length}</Chip>
                    <Accordion.Indicator />
                  </Accordion.Trigger>
                </Accordion.Heading>
                <Accordion.Panel>
                  <Accordion.Body>
                    <ExecGroupTable entries={g.entries} onSelect={open_exec} />
                  </Accordion.Body>
                </Accordion.Panel>
              </Accordion.Item>
            ))}
          </Accordion>
        )}
      </section>

      {/* ───────── SECTION 2: loader error logs ───────── */}
      <section className="space-y-4">
        <SectionHeader
          icon ={<DangerTriangle size={18} color="rgba(255,255,255,0.5)" weight="Bold" />}
          title="Error logs (loader)"
          count={errors.length}
        />
        {errors.length === 0 ? (
          <p className="py-8 text-center text-[14px] text-foreground/40">No loader errors logged yet.</p>
        ) : (
          <ErrorTable rows={errors} onSelect={open_err} />
        )}
      </section>

      {/* ───────── SECTION 3: kick logs ───────── */}
      <section className="space-y-4">
        <SectionHeader
          icon ={<Forbidden size={18} color="rgba(255,255,255,0.5)" weight="Bold" />}
          title="Kick logs"
          count={kicks.length}
        />
        {kicks.length === 0 ? (
          <p className="py-8 text-center text-[14px] text-foreground/40">No kicks logged yet.</p>
        ) : (
          <KickTable rows={kicks} onSelect={open_kick} />
        )}
      </section>

      {/* exec detail modal */}
      <AppModal state={__modal} title="Execution detail" size="lg" footer={<Button slot="close" variant="secondary">Close</Button>}>
        {selected && (
          <DetailRows rows={[
            ['Executor',     selected.executor],
            ['Unregistered', selected.unregistered_header],
            ['Outcome',      selected.outcome],
            ['Code',         selected.code],
            ['Reason',       selected.reason],
            ['Date',         fmt_ts(selected.ts)],
            ['Discord ID',   selected.discord_id],
            ['Script Name',  selected.script_name],
            ['Script ID',    selected.script_id],
            ['HWID',         selected.hwid_hash],
            ['IP hash',      selected.ip_hash],
            ['Loader ver',   selected.loader_version],
          ]} />
        )}
      </AppModal>

      {/* loader error detail modal */}
      <AppModal state={__err_modal} title="Loader error detail" size="lg" footer={<Button slot="close" variant="secondary">Close</Button>}>
        {sel_err && (
          <DetailRows rows={[
            ['Reason',     sel_err.reason],
            ['Endpoint',   sel_err.endpoint],
            ['Date',       fmt_ts(sel_err.ts)],
            ['Detail',     sel_err.detail],
            ['Script ID',  sel_err.script_uuid],
            ['HWID',       sel_err.hwid_hash],
            ['HWID before', sel_err.prev_hwid_hash],
            ['HWID after',  sel_err.new_hwid_hash],
            ['IP hash',    sel_err.ip_hash],
            ['Session',    sel_err.session_id],
            ['Key prefix', sel_err.key_prefix],
          ]} />
        )}
      </AppModal>

      {/* kick detail modal */}
      <AppModal state={__kick_modal} title="Kick detail" size="lg" footer={<Button slot="close" variant="secondary">Close</Button>}>
        {sel_kick && (
          <DetailRows rows={[
            ['Message',    sel_kick.message],
            ['Type',       sel_kick.kind],
            ['Reason',     sel_kick.reason],
            ['Endpoint',   sel_kick.endpoint],
            ['Date',       fmt_ts(sel_kick.ts)],
            ['Detail',     sel_kick.detail],
            ['Discord ID', sel_kick.discord_id],
            ['Script ID',  sel_kick.script_uuid],
            ['HWID',       sel_kick.hwid_hash],
            ['HWID before', sel_kick.prev_hwid_hash],
            ['HWID after',  sel_kick.new_hwid_hash],
            ['IP hash',    sel_kick.ip_hash],
            ['Session',    sel_kick.session_id],
            ['Key prefix', sel_kick.key_prefix],
          ]} />
        )}
      </AppModal>

    </div>
  )

}
