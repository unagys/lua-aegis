'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Input }                     from '@hui-component/input'
import { Chip }                      from '@hui-component/chip'
import { Button }                    from '@hui-component/button'
import { Accordion }                 from '@hui-component/accordion'
import { Table }                     from '@hui-component/table'
import { AppModal, useOverlayState } from '@hui-component/modal'

// - operator dashboard for executor-fingerprint exec logs. HeroUI Accordion (per executor) → Table.   - \\
// - live via WebSocket (/ws/exec-logs); falls back to 3s polling if WS closes / Redis is absent.       - \\
// - 403 → restricted state (only the operator discord_id can read).                                    - \\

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

const __POLL_MS = 3000
const __CAP     = 1000          // - client-side cap per group (mirrors the server LTRIM) - \\

function fmt_ts(ms: number): string {

  try { return new Date(ms).toLocaleString() } catch { return String(ms) }

}

function trunc(s: string | null | undefined, n: number): string {

  if (!s) return '—'
  return s.length > n ? s.slice(0, n) + '…' : s

}

function entry_matches(e: exec_entry, q: string): boolean {

  if (!q) return true
  const __hay = [e.code, e.reason, e.hwid_hash, e.discord_id, e.script_name, e.script_id, e.ip_hash, e.outcome, e.executor, e.unregistered_header]
    .filter(Boolean)
    .join(' ')
    .toLowerCase()
  return __hay.includes(q)

}

export default function ExecFingerprintLogsPage() {

  const [groups,    set_groups]    = useState<Record<string, exec_entry[]>>({})
  const [search,    set_search]    = useState('')
  const [error,     set_error]     = useState<string | null>(null)
  const [forbidden, set_forbidden] = useState(false)
  const [selected,  set_selected]  = useState<exec_entry | null>(null)
  const __modal    = useOverlayState()
  const __poll_ref = useRef<ReturnType<typeof setInterval> | null>(null)

  const load = useCallback(async () => {

    try {
      const res = await fetch('/api/v3/sync/executor-fingerprinting/logs', { credentials: 'include', cache: 'no-store' })
      if (res.status === 403) { set_forbidden(true); return }
      const json = await res.json() as { success?: boolean; data?: { groups?: Record<string, exec_entry[]> }; error?: string }
      if (!res.ok || !json.success || !json.data) { set_error(json.error ?? 'Failed to load'); return }
      set_groups(json.data.groups ?? {})
      set_error(null)
    } catch {
      set_error('Network error')
    }

  }, [])

  // - prepend a live (WS-pushed) entry into its executor group, capped. - \\
  const push_entry = useCallback((e: exec_entry) => {

    const __key = e.executor || 'no-fingerprint'
    set_groups(prev => ({ ...prev, [__key]: [e, ...(prev[__key] ?? [])].slice(0, __CAP) }))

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
      __ws.onmessage = ev => { try { push_entry(JSON.parse(ev.data as string) as exec_entry) } catch { /* drop */ } }
      __ws.onopen    = () => stop_poll()                // - WS live → stop polling - \\
      __ws.onclose   = () => { if (!__closed) start_poll() }   // - fell back to polling - \\
      __ws.onerror   = () => { try { __ws?.close() } catch { /* */ } }
    } catch {
      start_poll()
    }

    return () => {
      __closed = true
      stop_poll()
      try { __ws?.close() } catch { /* */ }
    }

  }, [load, push_entry, start_poll, stop_poll])

  const open_details = useCallback((e: exec_entry) => { set_selected(e); __modal.open() }, [__modal])

  const q = search.trim().toLowerCase()

  const view = useMemo(() =>
    Object.entries(groups)
      .map(([header, entries]) => ({ header, entries: entries.filter(e => entry_matches(e, q)) }))
      .filter(g => g.entries.length > 0 || !q)
      .sort((a, b) => a.header.localeCompare(b.header)),
  [groups, q])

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
    <div className="mx-auto w-full max-w-6xl px-4 py-8">

      <div>
        <h1 className="text-[22px] font-medium text-foreground tracking-[-0.5px]">Executor fingerprint logs</h1>
        <p className="mt-1 text-[13px] text-foreground/45">Every /init attempt, grouped by executor. Live via WebSocket.</p>
      </div>

      <div className="mt-5">
        <Input
          aria-label  ="Search logs"
          placeholder ="Search code / reason / discord / script / hwid…"
          value       ={search}
          onChange    ={e => set_search(e.target.value)}
          fullWidth
        />
      </div>

      {error && <p className="mt-4 text-[13px] text-rose-400">{error}</p>}

      {view.length === 0 ? (
        <p className="py-12 text-center text-[14px] text-foreground/40">No executions logged yet.</p>
      ) : (
        <Accordion variant="surface" className="mt-5">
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
                  <Table aria-label={`${g.header} executions`}>
                    <Table.ScrollContainer>
                      <Table.Content>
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
                                <Button size="sm" variant="ghost" onPress={() => open_details(e)}>Details</Button>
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

      <AppModal
        state ={__modal}
        title ="Execution detail"
        size  ="lg"
        footer={<Button slot="close" variant="secondary">Close</Button>}
      >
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

    </div>
  )

}
