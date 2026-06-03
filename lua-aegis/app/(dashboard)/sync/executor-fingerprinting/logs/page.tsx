'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Input }                       from '@hui-component/input'
import { Chip }                        from '@hui-component/chip'
import { Button }                      from '@hui-component/button'
import { Accordion }                   from '@hui-component/accordion'
import { Table }                       from '@hui-component/table'
import { AppModal, useOverlayState }   from '@hui-component/modal'
import { History, DangerTriangle }     from '@solar-icons/react'

// - operator dashboard. TWO separate sections: (1) executor-fingerprint exec logs (Accordion per       - \\
// - executor → Table), (2) loader error logs (flat Table of every v9 failure/kick). live via WebSocket  - \\
// - (/ws/exec-logs, messages tagged kind:exec|error); falls back to 3s polling. 403 → restricted state. - \\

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
  session_id ?: string
  key_prefix ?: string
  script_uuid?: string
  detail     ?: string
}

const __POLL_MS = 3000
const __CAP     = 1000          // - client-side cap (mirrors the server LTRIM) - \\

function fmt_ts(ms: number): string {

  try { return new Date(ms).toLocaleString() } catch { return String(ms) }

}

function trunc(s: string | null | undefined, n: number): string {

  if (!s) return '—'
  return s.length > n ? s.slice(0, n) + '…' : s

}

function exec_matches(e: exec_entry, q: string): boolean {

  if (!q) return true
  return [e.code, e.reason, e.hwid_hash, e.discord_id, e.script_name, e.script_id, e.ip_hash, e.outcome, e.executor, e.unregistered_header]
    .filter(Boolean).join(' ').toLowerCase().includes(q)

}

function err_matches(e: loader_error_entry, q: string): boolean {

  if (!q) return true
  return [e.endpoint, e.reason, e.hwid_hash, e.ip_hash, e.session_id, e.script_uuid, e.detail, e.key_prefix]
    .filter(Boolean).join(' ').toLowerCase().includes(q)

}

function err_color(reason: string): 'danger' | 'warning' | 'default' {

  const __r = reason.toLowerCase()
  if (__r.startsWith('tamper:') || __r.includes('banned') || __r.includes('mismatch')) return 'danger'
  if (__r.includes('expired') || __r.includes('replay') || __r.includes('outdated')) return 'warning'
  return 'default'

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

export default function ExecFingerprintLogsPage() {

  const [groups,    set_groups]    = useState<Record<string, exec_entry[]>>({})
  const [errors,    set_errors]    = useState<loader_error_entry[]>([])
  const [search,    set_search]    = useState('')
  const [error,     set_error]     = useState<string | null>(null)
  const [forbidden, set_forbidden] = useState(false)
  const [selected,  set_selected]  = useState<exec_entry | null>(null)
  const [sel_err,   set_sel_err]   = useState<loader_error_entry | null>(null)
  const __modal     = useOverlayState()
  const __err_modal = useOverlayState()
  const __poll_ref  = useRef<ReturnType<typeof setInterval> | null>(null)

  const load = useCallback(async () => {

    try {
      const res = await fetch('/api/v3/sync/executor-fingerprinting/logs', { credentials: 'include', cache: 'no-store' })
      if (res.status === 403) { set_forbidden(true); return }
      const json = await res.json() as { success?: boolean; data?: { groups?: Record<string, exec_entry[]>; errors?: loader_error_entry[] }; error?: string }
      if (!res.ok || !json.success || !json.data) { set_error(json.error ?? 'Failed to load'); return }
      set_groups(json.data.groups ?? {})
      set_errors(json.data.errors ?? [])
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

  }, [load, push_entry, push_error, start_poll, stop_poll])

  const open_exec = useCallback((e: exec_entry) => { set_selected(e); __modal.open() }, [__modal])
  const open_err  = useCallback((e: loader_error_entry) => { set_sel_err(e); __err_modal.open() }, [__err_modal])

  const q = search.trim().toLowerCase()

  const view = useMemo(() =>
    Object.entries(groups)
      .map(([header, entries]) => ({ header, entries: entries.filter(e => exec_matches(e, q)) }))
      .filter(g => g.entries.length > 0 || !q)
      .sort((a, b) => a.header.localeCompare(b.header)),
  [groups, q])

  const err_view = useMemo(() => errors.filter(e => err_matches(e, q)), [errors, q])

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

      <Input
        aria-label  ="Search logs"
        placeholder ="Search reason / code / hwid / ip / session / script…"
        value       ={search}
        onChange    ={e => set_search(e.target.value)}
        fullWidth
      />

      {error && <p className="text-[13px] text-rose-400">{error}</p>}

      {/* ───────── SECTION 1: executor fingerprint logs ───────── */}
      <section className="space-y-4">
        <SectionHeader
          icon ={<History size={18} color="rgba(255,255,255,0.5)" />}
          title="Executor fingerprint logs"
        />
        {view.length === 0 ? (
          <p className="py-8 text-center text-[14px] text-foreground/40">No executions logged yet.</p>
        ) : (
          <Accordion variant="surface">
            {view.map(g => (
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
                    <Table>
                      <Table.ScrollContainer>
                        <Table.Content aria-label={`${g.header} executions`} className="min-w-[800px] whitespace-nowrap">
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
                            {g.entries.map((e, i) => (
                              <Table.Row id={`${e.ts}-${i}`} key={`${e.ts}-${i}`}>
                                <Table.Cell>
                                  <span className="inline-flex items-center gap-1.5">
                                    <Chip size="sm" variant="soft" color={e.outcome === 'ok' ? 'success' : 'danger'}>
                                      {e.outcome === 'ok' ? 'ok' : (e.code ?? 'fail')}
                                    </Chip>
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
                                <Table.Cell>
                                  <Button size="sm" variant="ghost" onPress={() => open_exec(e)}>Details</Button>
                                </Table.Cell>
                              </Table.Row>
                            ))}
                          </Table.Body>
                        </Table.Content>
                      </Table.ScrollContainer>
                    </Table>
                  </Accordion.Body>
                </Accordion.Panel>
              </Accordion.Item>
            ))}
          </Accordion>
        )}
      </section>

      {/* ───────── SECTION 2: loader error logs (separate) ───────── */}
      <section className="space-y-4">
        <SectionHeader
          icon ={<DangerTriangle size={18} color="rgba(255,255,255,0.5)" weight="Bold" />}
          title="Error logs (loader)"
          count={err_view.length}
        />
        {err_view.length === 0 ? (
          <p className="py-8 text-center text-[14px] text-foreground/40">No loader errors logged yet.</p>
        ) : (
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
                  {err_view.map((e, i) => (
                    <Table.Row id={`${e.ts}-${i}`} key={`${e.ts}-${i}`}>
                      <Table.Cell>
                        <Chip size="sm" variant="soft" color={err_color(e.reason)}>{e.reason}</Chip>
                      </Table.Cell>
                      <Table.Cell><span className="tabular-nums text-foreground/55">{fmt_ts(e.ts)}</span></Table.Cell>
                      <Table.Cell><span className="font-mono text-foreground/55">{e.endpoint.replace('v9.', '')}</span></Table.Cell>
                      <Table.Cell><span className="font-mono text-foreground/40">{trunc(e.hwid_hash, 12)}</span></Table.Cell>
                      <Table.Cell><span className="font-mono text-foreground/40">{trunc(e.ip_hash, 8)}</span></Table.Cell>
                      <Table.Cell><span className="font-mono text-foreground/40">{trunc(e.session_id, 8)}</span></Table.Cell>
                      <Table.Cell>
                        <Button size="sm" variant="ghost" onPress={() => open_err(e)}>Details</Button>
                      </Table.Cell>
                    </Table.Row>
                  ))}
                </Table.Body>
              </Table.Content>
            </Table.ScrollContainer>
          </Table>
        )}
      </section>

      {/* exec detail modal */}
      <AppModal state={__modal} title="Execution detail" size="lg" footer={<Button slot="close" variant="secondary">Close</Button>}>
        {selected && (
          <div className="grid grid-cols-[140px_1fr] gap-x-4 gap-y-2 text-[13px]">
            {([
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
            ] as [string, unknown][])
              .filter(([, v]) => v !== undefined && v !== null && v !== '')
              .map(([k, v]) => (
                <div key={k} className="contents">
                  <span className="text-foreground/40">{k}</span>
                  <span className="font-mono text-foreground/80 break-all">{String(v)}</span>
                </div>
              ))}
          </div>
        )}
      </AppModal>

      {/* loader error detail modal */}
      <AppModal state={__err_modal} title="Loader error detail" size="lg" footer={<Button slot="close" variant="secondary">Close</Button>}>
        {sel_err && (
          <div className="grid grid-cols-[140px_1fr] gap-x-4 gap-y-2 text-[13px]">
            {([
              ['Reason',     sel_err.reason],
              ['Endpoint',   sel_err.endpoint],
              ['Date',       fmt_ts(sel_err.ts)],
              ['Detail',     sel_err.detail],
              ['Script ID',  sel_err.script_uuid],
              ['HWID',       sel_err.hwid_hash],
              ['IP hash',    sel_err.ip_hash],
              ['Session',    sel_err.session_id],
              ['Key prefix', sel_err.key_prefix],
            ] as [string, unknown][])
              .filter(([, v]) => v !== undefined && v !== null && v !== '')
              .map(([k, v]) => (
                <div key={k} className="contents">
                  <span className="text-foreground/40">{k}</span>
                  <span className="font-mono text-foreground/80 break-all">{String(v)}</span>
                </div>
              ))}
          </div>
        )}
      </AppModal>

    </div>
  )

}
