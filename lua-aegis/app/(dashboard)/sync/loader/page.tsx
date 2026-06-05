'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Card }                       from '@hui-component/card'
import { Switch }                     from '@hui-component/switch'
import { Chip }                       from '@hui-component/chip'
import { Button }                     from '@hui-component/button'
import { Table }                      from '@hui-component/table'
import { Tabs }                       from '@hui-component/tabs'
import { Input, InputGroup }          from '@hui-component/input'
import { Tooltip as UITooltip }       from '@hui-component/tooltip'
import { ScrollShadow }               from '@hui-component/scroll-shadow'
import { AppModal, useOverlayState }  from '@hui-component/modal'
import {
  CodeSquare, DangerTriangle, PenNewSquare,
  Magnifer, TrashBinMinimalistic, AltArrowDown, Command,
}                                     from '@solar-icons/react'
import { cn, csrf_fetch }             from '@/lib/utils'
import { DevLuraphModal }             from '@/components/features/dev_luraph_modal'
import { CopyButton }                 from '@/components/docs/copy_button'

// - operator-only "Loader" tab. frame mirrors the other dashboard pages (SectionHeader + HeroUI Card). - \\
// -   1. versions — HeroUI Table, [Current] badge, per-row Details (pencil) modal: note + target URL    - \\
// -      (display-only) + promote/revert/rebuild. pending build → "update now?" modal.                   - \\
// -   2. testing mode — HeroUI Switch toggles + scope inputs + a live verbose console styled like        - \\
// -      /sync/system (search + level filter + ScrollShadow + new-logs pill).                            - \\
// - transitions.dev: success-check on a build going live + t-logline on streamed console lines.          - \\

const __TARGET_API_URL = 'https://luaegis.net'   // - display-only; the build_loader hardcoded base_url - \\
const __LOADER_BASE     = 'https://loader.luaegis.net'   // - dev snippet base (loader subdomain) - \\

type loader_build_status = 'pending' | 'live' | 'archived'

interface loader_build {
  version   : number
  size_bytes: number
  sha256    : string
  status    : loader_build_status
  created_at: number
  note     ?: string
}

interface loader_status {
  live       : loader_build | null
  pending    : loader_build | null
  min_version: number
  versions   : loader_build[]
}

interface testing_config {
  enabled          : boolean
  operator_sessions: boolean
  script_ids       : string[]
  key_ids          : string[]
}

type luraph_opt_value = string | boolean

interface dev_config {
  enabled       : boolean
  roblox_ids    : string[]
  script_ids    : string[]
  key_ids       : string[]
  luraph_options: Record<string, luraph_opt_value>
}

interface dev_build_info {
  exists: boolean
  mtime : number | null
  size  : number | null
}

interface test_log_entry {
  ts         : number
  session_id?: string
  discord_id?: string | null
  level      : 'info' | 'warn' | 'error'
  tag        : string
  message    : string
}

interface console_line extends test_log_entry { __k: number; __fresh: boolean }

const __POLL_MS      = 3000
const __CONSOLE_CAP  = 1000
const __CONSOLE_VIEW = 500

function fmt_ts(ms: number): string {

  try { return new Date(ms).toLocaleString() } catch { return String(ms) }

}

function fmt_clock(ms: number): string {

  try { return new Date(ms).toLocaleTimeString() } catch { return String(ms) }

}

function fmt_kb(bytes: number): string {

  return `${(bytes / 1024).toFixed(1)} KB`

}

// - parse a comma-separated id input into a clean string[] (trim + drop empties). - \\
function parse_csv(s: string): string[] {

  return s.split(',').map(x => x.trim()).filter(Boolean)

}

// - "Jun 5, 2026 · 12:31 AM" — human build headline (the epoch version reads better as a date). - \\
function fmt_build(ms: number): string {

  try {
    const d    = new Date(ms)
    const date = d.toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
    const time = d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })
    return `${date} · ${time}`
  } catch { return String(ms) }

}

// - coarse relative time for the live stat ("just now" / "12 min ago" / "3 hours ago"). - \\
function fmt_relative(ms: number): string {

  const diff = Date.now() - ms
  if (diff < 45_000) return 'just now'
  const mins = Math.round(diff / 60_000)
  if (mins < 60) return `${mins} min ago`
  const hours = Math.round(diff / 3_600_000)
  if (hours < 24) return `${hours} ${hours === 1 ? 'hour' : 'hours'} ago`
  const days = Math.round(diff / 86_400_000)
  return `${days} ${days === 1 ? 'day' : 'days'} ago`

}

// - auto-builds save the note as "build <ISO>" which just echoes the build time → treat as no note. - \\
function is_auto_note(note?: string): boolean {

  if (!note) return false
  return /^build \d{4}-\d{2}-\d{2}T/.test(note.trim())

}

// - dashboard-style section heading (mirrors system / exec-logs operator pages). - \\
function SectionHeader({ icon, title, right }: { icon: React.ReactNode; title: string; right?: React.ReactNode }) {

  return (
    <div className="flex items-center gap-2.5">
      {icon}
      <span className="text-base font-medium text-white/80" style={{ letterSpacing: '-0.3px' }}>{title}</span>
      {right && <span className="ml-auto">{right}</span>}
    </div>
  )

}

// - transitions.dev success-check (10-success-check). mounts fresh per render → plays once. the path - \\
// - length is measured on mount so the stroke-draw is exact (overrides the global dasharray:20).      - \\
function SuccessCheck() {

  const __wrap = useRef<HTMLSpanElement>(null)
  const __path = useRef<SVGPathElement>(null)

  useEffect(() => {
    const p = __path.current
    if (p) { const len = Math.ceil(p.getTotalLength()); p.style.strokeDasharray = String(len); p.style.strokeDashoffset = String(len) }
    const w = __wrap.current
    if (w) { w.setAttribute('data-state', 'out'); void w.offsetWidth; w.setAttribute('data-state', 'in') }
  }, [])

  return (
    <span ref={__wrap} className="t-success-check text-emerald-400" data-state="out" aria-hidden style={{ width: 18, height: 18 }}>
      <svg viewBox="0 0 48 48" fill="none" width="18" height="18">
        <path ref={__path} d="M13 25 l7 7 l15 -17" stroke="currentColor" strokeWidth={5} strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </span>
  )

}

const __status_color: Record<loader_build_status, 'success' | 'warning' | 'default'> = {
  live: 'success', pending: 'warning', archived: 'default',
}

const __status_label: Record<loader_build_status, string> = {
  live: 'Current', pending: 'On Pending', archived: 'Archived',
}

export default function LoaderPage() {

  const [status,    set_status]    = useState<loader_status | null>(null)
  const [testing,   set_testing]   = useState<testing_config | null>(null)
  const [logs,      set_logs]      = useState<console_line[]>([])
  const [forbidden, set_forbidden] = useState(false)
  const [error,     set_error]     = useState<string | null>(null)
  const [busy,      set_busy]      = useState<string | null>(null)
  const [flash,     set_flash]     = useState<number | null>(null)   // - version that just went live - \\

  // - editable scope inputs (comma-separated), seeded from the loaded config. - \\
  const [scripts_text, set_scripts_text] = useState('')
  const [keys_text,    set_keys_text]    = useState('')
  const [scope_dirty,  set_scope_dirty]  = useState(false)

  // - development-mode state (dev config + custom-obf dev build + allowlist inputs + generated snippet). - \\
  const [dev,         set_dev]         = useState<dev_config | null>(null)
  const [dev_build,   set_dev_build]   = useState<dev_build_info | null>(null)
  const [dev_roblox,  set_dev_roblox]  = useState('')
  const [dev_scripts, set_dev_scripts] = useState('')
  const [dev_keys,    set_dev_keys]    = useState('')
  const [dev_dirty,   set_dev_dirty]   = useState(false)
  const [dev_snippet, set_dev_snippet] = useState<string | null>(null)

  // - per-version Details modal state - \\
  const [detail,     set_detail]     = useState<loader_build | null>(null)
  const [note_draft, set_note_draft] = useState('')

  // - console viewer state (mirrors /sync/system) - \\
  const [search,  set_search]  = useState('')
  const [level,   set_level]   = useState<'all' | 'info' | 'warn' | 'error'>('all')
  const [unseen,  set_unseen]  = useState(0)

  const __pending_modal = useOverlayState()
  const __detail_modal  = useOverlayState()
  const __luraph_modal  = useOverlayState()
  const __seen_pending  = useRef<number | null>(null)
  const __ws_open_ref   = useRef(false)
  const __seq           = useRef(0)
  const __scroll_ref    = useRef<HTMLDivElement | null>(null)
  const __pinned        = useRef(false)

  const load = useCallback(async () => {

    try {
      const res = await fetch('/api/v3/sync/loader', { credentials: 'include', cache: 'no-store' })
      if (res.status === 403) { set_forbidden(true); return }
      const json = await res.json() as {
        success?: boolean
        data?   : { status: loader_status | null; testing: testing_config | null; test_logs: test_log_entry[]; dev: dev_config | null; dev_build: dev_build_info | null }
        error?  : string
      }
      if (!res.ok || !json.success || !json.data) { set_error(json.error ?? 'Failed to load'); return }

      set_status(json.data.status)
      set_testing(json.data.testing)
      set_dev(json.data.dev)
      set_dev_build(json.data.dev_build)
      // - test_logs come newest-first; the console renders chronologically (newest at the bottom). - \\
      if (!__ws_open_ref.current) {
        const __chron = [...json.data.test_logs].reverse().slice(-__CONSOLE_CAP)
        set_logs(__chron.map(e => ({ ...e, __k: ++__seq.current, __fresh: false })))
      }
      if (!scope_dirty && json.data.testing) {
        set_scripts_text(json.data.testing.script_ids.join(', '))
        set_keys_text(json.data.testing.key_ids.join(', '))
      }
      if (!dev_dirty && json.data.dev) {
        set_dev_roblox(json.data.dev.roblox_ids.join(', '))
        set_dev_scripts(json.data.dev.script_ids.join(', '))
        set_dev_keys(json.data.dev.key_ids.join(', '))
      }
      set_error(null)
    } catch {
      set_error('Network error')
    }

  }, [scope_dirty, dev_dirty])

  useEffect(() => {

    void load()

    let __ws: WebSocket | null = null
    try {
      const __proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:'
      __ws = new WebSocket(`${__proto}//${window.location.host}/ws/exec-logs`)
      __ws.onmessage = ev => {
        try {
          const __msg = JSON.parse(ev.data as string) as { kind?: string; entry?: unknown }
          if (__msg.kind === 'test' && __msg.entry) {
            set_logs(prev => [...prev, { ...(__msg.entry as test_log_entry), __k: ++__seq.current, __fresh: true }].slice(-__CONSOLE_CAP))
            if (!__pinned.current) set_unseen(u => u + 1)
          }
          if (__msg.kind === 'test_clear') { set_logs([]); set_unseen(0) }
        } catch { /* drop */ }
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

  }, [load])

  // - auto-open "update now?" once per newly-seen pending version. - \\
  useEffect(() => {

    const __pv = status?.pending?.version ?? null
    if (__pv && __seen_pending.current !== __pv) {
      __seen_pending.current = __pv
      __pending_modal.open()
    }

  }, [status?.pending?.version, __pending_modal])

  const do_action = useCallback(async (key: string, payload: Record<string, unknown>): Promise<boolean> => {

    set_busy(key)
    set_error(null)
    try {
      const res  = await csrf_fetch('/api/v3/sync/loader', {
        method : 'POST',
        headers: { 'content-type': 'application/json' },
        body   : JSON.stringify(payload),
      })
      const json = await res.json() as { success?: boolean; error?: string }
      if (!res.ok || json.success === false) { set_error(json.error ?? 'Action failed'); return false }
      await load()
      return true
    } catch {
      set_error('Network error')
      return false
    } finally {
      set_busy(null)
    }

  }, [load])

  // - promote / revert both make a version live → fire the success-check flash. - \\
  const make_live = useCallback(async (action: 'promote' | 'revert', version: number): Promise<boolean> => {
    const ok = await do_action(`${action}:${version}`, { action, version })
    if (ok) { set_flash(version); window.setTimeout(() => set_flash(null), 1800) }
    return ok
  }, [do_action])

  const rebuild        = useCallback(() => do_action('rebuild', { action: 'rebuild' }), [do_action])
  const toggle_testing = useCallback((patch: Partial<testing_config>) => do_action('testing', { action: 'testing-config', ...patch }), [do_action])
  const clear_console  = useCallback(() => { void do_action('clear', { action: 'testing-clear' }).then(() => { set_logs([]); set_unseen(0) }) }, [do_action])

  const save_scope = useCallback(() => {
    const script_ids = parse_csv(scripts_text)
    const key_ids    = parse_csv(keys_text)
    void do_action('scope', { action: 'testing-config', script_ids, key_ids }).then(ok => { if (ok) set_scope_dirty(false) })
  }, [scripts_text, keys_text, do_action])

  // - development mode actions - \\
  const toggle_dev = useCallback((patch: Partial<dev_config>) => do_action('dev', { action: 'dev-config', ...patch }), [do_action])

  const save_dev_scope = useCallback(() => {
    const roblox_ids = parse_csv(dev_roblox)
    const script_ids = parse_csv(dev_scripts)
    const key_ids    = parse_csv(dev_keys)
    void do_action('dev-scope', { action: 'dev-config', roblox_ids, script_ids, key_ids }).then(ok => { if (ok) set_dev_dirty(false) })
  }, [dev_roblox, dev_scripts, dev_keys, do_action])

  const save_luraph = useCallback((opts: Record<string, luraph_opt_value>) => { void do_action('luraph', { action: 'dev-config', luraph_options: opts }) }, [do_action])

  const build_dev = useCallback(() => do_action('dev-build', { action: 'dev-build' }), [do_action])

  const gen_dev_token = useCallback(async () => {
    set_busy('dev-token')
    set_error(null)
    try {
      const res  = await csrf_fetch('/api/v3/sync/loader', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'dev-token' }) })
      const json = await res.json() as { success?: boolean; data?: { token: string }; error?: string }
      if (!res.ok || !json.success || !json.data) { set_error(json.error ?? 'Failed to generate token'); return }
      const sid = dev?.script_ids[0] ?? ''
      set_dev_snippet(`loadstring(game:HttpGet("${__LOADER_BASE}/scripts/v4/loaders/${sid}.lua?dev=1&t=${json.data.token}"))("YOUR_SCRIPT_KEY")`)
    } catch {
      set_error('Network error')
    } finally {
      set_busy(null)
    }
  }, [dev])


  const open_detail = useCallback((b: loader_build) => {
    set_detail(b)
    // - auto-ISO notes are display-noise; seed the editor blank so a real note replaces it. - \\
    set_note_draft(is_auto_note(b.note) ? '' : (b.note ?? ''))
    __detail_modal.open()
  }, [__detail_modal])

  const save_note = useCallback(() => {
    if (!detail) return
    void do_action(`note:${detail.version}`, { action: 'set-note', version: detail.version, note: note_draft })
  }, [detail, note_draft, do_action])

  // - filtered console view (search + level), capped to the last N for render perf. - \\
  const __view_lines = useMemo(() => {
    const q = search.trim().toLowerCase()
    let arr = logs
    if (level !== 'all') arr = arr.filter(l => l.level === level)
    if (q)               arr = arr.filter(l => l.message.toLowerCase().includes(q) || l.tag.toLowerCase().includes(q))
    return arr.length > __CONSOLE_VIEW ? arr.slice(arr.length - __CONSOLE_VIEW) : arr
  }, [logs, search, level])

  const recompute_scroll = useCallback(() => {
    const el = __scroll_ref.current
    if (!el) return
    const at = el.scrollHeight - el.scrollTop - el.clientHeight <= 16
    __pinned.current = at
    if (at) set_unseen(0)
  }, [])

  // - follow the bottom only while pinned (default OFF), then refresh pin state. - \\
  useEffect(() => {
    const el = __scroll_ref.current
    if (!el) return
    if (__pinned.current) el.scrollTop = el.scrollHeight
    recompute_scroll()
  }, [__view_lines, recompute_scroll])

  const jump_to_bottom = useCallback(() => {
    const el = __scroll_ref.current
    if (!el) return
    el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' })
    __pinned.current = true
    set_unseen(0)
  }, [])

  const live_version = status?.live?.version ?? null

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
    <div className="space-y-6">

      <SectionHeader
        icon ={<CodeSquare size={18} color="rgba(255,255,255,0.5)" weight="Bold" />}
        title="Loader"
        right={
          <Button size="sm" variant="secondary" isDisabled={busy === 'rebuild'} onPress={() => void rebuild()}>
            {busy === 'rebuild' ? 'Rebuilding…' : 'Rebuild now'}
          </Button>
        }
      />

      {error && <p className="text-[13px] text-rose-400">{error}</p>}

      {/* ───────── CARD 1: versions ───────── */}
      <Card>
        <Card.Header>
          <Card.Title style={{ letterSpacing: '-0.3px' }}>Versions</Card.Title>
        </Card.Header>
        <Card.Content className="p-0">

          {/* live + min-version gate — labeled stats (replaces the old bare-text subtitle) */}
          <div className="mx-4 mt-4 mb-3 flex flex-col gap-2.5 sm:flex-row">
            <div className="flex-1 rounded-xl border border-white/[0.07] bg-white/[0.025] px-3.5 py-2.5">
              <div className="flex items-center gap-1.5 text-[11px] text-foreground/40">
                <span className="inline-block h-1.5 w-1.5 rounded-full bg-emerald-400 shadow-[0_0_6px_rgba(52,211,153,0.6)]" />
                Live
                {flash !== null && (
                  <span className="ml-auto inline-flex items-center gap-1 text-emerald-300/90"><SuccessCheck /> v{flash} now live</span>
                )}
              </div>
              <div className="mt-1 text-[13.5px] tabular-nums text-foreground/80">
                {live_version != null
                  ? <span key={live_version} className="t-text-swap-in">v{live_version}</span>
                  : '—'}
              </div>
              <div className="mt-0.5 text-[11px] text-foreground/40">
                {status?.live
                  ? `built ${fmt_relative(status.live.created_at)} · ${fmt_kb(status.live.size_bytes)}`
                  : 'no build live'}
              </div>
            </div>
            <div className="flex-1 rounded-xl border border-white/[0.07] bg-white/[0.025] px-3.5 py-2.5">
              <div className="text-[11px] text-foreground/40">Min-version gate</div>
              <div className="mt-1 text-[13.5px] tabular-nums text-foreground/80">
                {status?.min_version != null ? `≥ v${status.min_version}` : '—'}
              </div>
              <div className="mt-0.5 text-[11px] text-foreground/40">older loaders are locked out</div>
            </div>
          </div>

          {status?.pending && (
            <div className="mb-3 flex items-center gap-3 rounded-2xl border border-amber-400/30 bg-amber-400/[0.12] px-5 py-3">
              <DangerTriangle size={18} color="#fbbf24" weight="Bold" />
              <div className="flex-1 text-[13px]">
                <span className="text-amber-200/90">v{status.pending.version} is built and pending.</span>
                <span className="text-foreground/55"> Not live yet.</span>
              </div>
              <Button size="sm" variant="primary" isDisabled={busy === `promote:${status.pending.version}`} onPress={() => void make_live('promote', status!.pending!.version)}>
                {busy === `promote:${status.pending.version}` ? 'Updating…' : 'Update now'}
              </Button>
            </div>
          )}

          {!status || status.versions.length === 0 ? (
            <p className="py-10 text-center text-[14px] text-foreground/40">
              No managed builds yet. Run <span className="font-mono text-foreground/60">build-loader</span> (or “Rebuild now”) — it lands here as pending.
            </p>
          ) : (
            <Table>
              <Table.ScrollContainer>
                <Table.Content aria-label="Loader builds" className="min-w-[560px] whitespace-nowrap">
                  <Table.Header>
                    <Table.Column id="status">Status</Table.Column>
                    <Table.Column id="version" isRowHeader>Build</Table.Column>
                    <Table.Column id="size" className="text-right">Size</Table.Column>
                    <Table.Column id="note">Note</Table.Column>
                    <Table.Column id="actions">{''}</Table.Column>
                  </Table.Header>
                  <Table.Body>
                    {status.versions.map(b => (
                      <Table.Row id={String(b.version)} key={b.version}>
                        <Table.Cell>
                          <Chip size="sm" variant="soft" color={__status_color[b.status]}>{__status_label[b.status]}</Chip>
                        </Table.Cell>
                        <Table.Cell>
                          <div className="flex flex-col">
                            <span className="text-foreground/80">{fmt_build(b.created_at)}</span>
                            <span className="tabular-nums text-[11px] text-foreground/35">v{b.version}</span>
                          </div>
                        </Table.Cell>
                        <Table.Cell className="text-right"><span className="tabular-nums text-foreground/55">{fmt_kb(b.size_bytes)}</span></Table.Cell>
                        <Table.Cell><span className="text-foreground/60">{is_auto_note(b.note) ? '—' : (b.note || '—')}</span></Table.Cell>
                        <Table.Cell>
                          <Button isIconOnly size="sm" variant="ghost" aria-label="Details" onPress={() => open_detail(b)}>
                            <PenNewSquare size={15} color="rgba(255,255,255,0.55)" />
                          </Button>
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

      {/* ───────── CARD 2: testing mode ───────── */}
      <Card>
        <Card.Header className="flex flex-row items-start justify-between gap-4">
          <div>
            <Card.Title style={{ letterSpacing: '-0.3px' }}>Testing mode</Card.Title>
            <Card.Description className="mt-0.5 max-w-xl">
              When ON, in-scope loader sessions stream verbose flow (anti-tamper, init result, loader steps) into the console below. Out-of-scope customer sessions are unaffected.
            </Card.Description>
          </div>
          <Switch
            isSelected ={!!testing?.enabled}
            isDisabled ={busy === 'testing'}
            onChange   ={sel => void toggle_testing({ enabled: sel })}
          >
            <Switch.Control><Switch.Thumb /></Switch.Control>
          </Switch>
        </Card.Header>

        <Card.Content className="space-y-4">

          {/* scope — flat (no nested frame) */}
          <div className="flex items-center justify-between gap-3">
            <span className="text-[13px] text-foreground/80">My own sessions (operator)</span>
            <Switch
              isSelected ={!!testing?.operator_sessions}
              isDisabled ={busy === 'testing'}
              onChange   ={sel => void toggle_testing({ operator_sessions: sel })}
            >
              <Switch.Control><Switch.Thumb /></Switch.Control>
            </Switch>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <label className="text-[12px] text-foreground/50">Script IDs (comma-separated)</label>
              <Input
                value      ={scripts_text}
                onChange   ={e => { set_scripts_text((e as React.ChangeEvent<HTMLInputElement>).target.value); set_scope_dirty(true) }}
                placeholder="script-uuid-1, script-uuid-2"
                aria-label ="Script IDs"
                className  ="w-full bg-white/[0.06] hover:bg-white/[0.08]"
              />
            </div>
            <div className="space-y-1.5">
              <label className="text-[12px] text-foreground/50">Key IDs (comma-separated)</label>
              <Input
                value      ={keys_text}
                onChange   ={e => { set_keys_text((e as React.ChangeEvent<HTMLInputElement>).target.value); set_scope_dirty(true) }}
                placeholder="key-id-1, key-id-2"
                aria-label ="Key IDs"
                className  ="w-full bg-white/[0.06] hover:bg-white/[0.08]"
              />
            </div>
          </div>
          {scope_dirty && (
            <div className="flex justify-end">
              <Button size="sm" variant="secondary" isDisabled={busy === 'scope'} onPress={() => save_scope()}>
                {busy === 'scope' ? 'Saving…' : 'Save scope'}
              </Button>
            </div>
          )}

        </Card.Content>
      </Card>

      {/* ───────── CARD 2.5: development mode ───────── */}
      <Card>
        <Card.Header className="flex flex-row items-start justify-between gap-4">
          <div>
            <Card.Title style={{ letterSpacing: '-0.3px' }}>Development mode</Card.Title>
            <Card.Description className="mt-0.5 max-w-xl">
              Admin-only. Serves a custom-obfuscated dev loader (your Luraph settings) to the allowlisted target with full verbose telemetry. When off, the dev loader returns 404.
            </Card.Description>
          </div>
          <Switch
            isSelected ={!!dev?.enabled}
            isDisabled ={busy === 'dev'}
            onChange   ={sel => void toggle_dev({ enabled: sel })}
          >
            <Switch.Control><Switch.Thumb /></Switch.Control>
          </Switch>
        </Card.Header>

        <Card.Content className="space-y-4">

          {/* allowlist target — script AND key required; roblox-id optional (empty = any) */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div className="space-y-1.5">
              <label className="text-[12px] text-foreground/50">Script IDs (comma-separated)</label>
              <Input
                value      ={dev_scripts}
                onChange   ={e => { set_dev_scripts((e as React.ChangeEvent<HTMLInputElement>).target.value); set_dev_dirty(true) }}
                placeholder="script-uuid"
                aria-label ="Dev script IDs"
                className  ="w-full bg-white/[0.06] hover:bg-white/[0.08]"
              />
            </div>
            <div className="space-y-1.5">
              <label className="text-[12px] text-foreground/50">Key IDs (comma-separated)</label>
              <Input
                value      ={dev_keys}
                onChange   ={e => { set_dev_keys((e as React.ChangeEvent<HTMLInputElement>).target.value); set_dev_dirty(true) }}
                placeholder="key-id"
                aria-label ="Dev key IDs"
                className  ="w-full bg-white/[0.06] hover:bg-white/[0.08]"
              />
            </div>
            <div className="space-y-1.5">
              <label className="text-[12px] text-foreground/50">Roblox user IDs (optional)</label>
              <Input
                value      ={dev_roblox}
                onChange   ={e => { set_dev_roblox((e as React.ChangeEvent<HTMLInputElement>).target.value); set_dev_dirty(true) }}
                placeholder="empty = any"
                aria-label ="Dev roblox user IDs"
                className  ="w-full bg-white/[0.06] hover:bg-white/[0.08]"
              />
            </div>
          </div>
          {dev_dirty && (
            <div className="flex justify-end">
              <Button size="sm" variant="secondary" isDisabled={busy === 'dev-scope'} onPress={() => save_dev_scope()}>
                {busy === 'dev-scope' ? 'Saving…' : 'Save allowlist'}
              </Button>
            </div>
          )}

          {/* luraph settings + build */}
          <div className="flex flex-wrap items-center gap-2 border-t border-white/[0.06] pt-4">
            <Button size="sm" variant="secondary" onPress={() => __luraph_modal.open()}>
              <Command size={14} weight="Linear" color="rgba(255,255,255,0.55)" />
              <span>Luraph settings</span>
            </Button>
            <Button size="sm" variant="secondary" isDisabled={busy === 'dev-build'} onPress={() => void build_dev()}>
              {busy === 'dev-build' ? 'Building…' : 'Build dev loader'}
            </Button>
            <span className="text-[12px] text-foreground/40">
              {dev_build?.exists && dev_build.mtime != null
                ? `dev build ${fmt_relative(dev_build.mtime)} · ${fmt_kb(dev_build.size ?? 0)}`
                : 'no dev build yet'}
            </span>
          </div>

          {/* dev loader snippet */}
          <div className="space-y-1.5 border-t border-white/[0.06] pt-4">
            <div className="flex items-center justify-between">
              <label className="text-[12px] text-foreground/50">Dev loader snippet</label>
              <Button
                size      ="sm"
                variant   ="secondary"
                isDisabled={busy === 'dev-token' || !dev?.enabled || !dev?.script_ids?.length}
                onPress   ={() => void gen_dev_token()}
              >
                {busy === 'dev-token' ? 'Generating…' : 'Generate'}
              </Button>
            </div>
            {dev_snippet ? (
              <div className="space-y-1.5">
                <div className="rounded-xl bg-white/[0.04] px-3 py-2 font-mono text-[11px] break-all text-foreground/70">{dev_snippet}</div>
                <div className="flex items-center justify-between gap-3">
                  <span className="text-[11px] text-foreground/35">Replace YOUR_SCRIPT_KEY with the test key. Token expires in 1 hour.</span>
                  <CopyButton text={dev_snippet} variant="dark" />
                </div>
              </div>
            ) : (
              <p className="text-[11px] text-foreground/35">Enable dev mode + set a script, then generate a one-hour admin snippet to run the custom-obf loader.</p>
            )}
          </div>

        </Card.Content>
      </Card>

      {/* ───────── CARD 3: testing console (own frame) ───────── */}
      <Card>
        <Card.Header>
          <Card.Title style={{ letterSpacing: '-0.3px' }}>Testing console</Card.Title>
          <Card.Description className="mt-0.5">Verbose loader flow from in-scope sessions, live.</Card.Description>
        </Card.Header>
        <Card.Content className="space-y-3">

          <div className="flex flex-wrap items-center gap-2">
            <InputGroup className="flex-1 min-w-[200px] bg-white/[0.06] hover:bg-white/[0.08]">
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
                  <Tabs.Tab id="info">Info<Tabs.Indicator className="bg-accent" /></Tabs.Tab>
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
                isDisabled={busy === 'clear'}
                onPress  ={() => clear_console()}
              >
                <TrashBinMinimalistic size={14} color="#fb7185" />
                <span>Clear</span>
              </Button>
              <UITooltip.Content showArrow>
                <UITooltip.Arrow />
                <p>Clear the console</p>
              </UITooltip.Content>
            </UITooltip>
          </div>

          <div className="relative overflow-hidden rounded-3xl bg-white/[0.04]">
            <ScrollShadow
              ref      ={__scroll_ref}
              onScroll ={recompute_scroll}
              size     ={30}
              className="console-mono h-[46vh] text-[12px] leading-relaxed"
            >
              {__view_lines.map(l => (
                <div key={l.__k} className={cn('flex gap-2 px-3 py-0.5 hover:bg-white/[0.02]', l.__fresh && 't-logline')}>
                  <span className="shrink-0 text-foreground/25 tabular-nums">{fmt_clock(l.ts)}</span>
                  <span className="shrink-0 text-sky-300/70">[{l.tag}]</span>
                  {l.session_id && <span className="shrink-0 text-foreground/35">{l.session_id.slice(0, 8)}</span>}
                  <span className={cn(
                    'whitespace-pre-wrap break-all',
                    l.level === 'error' ? 'text-rose-400/90' : l.level === 'warn' ? 'text-amber-300/90' : 'text-foreground/70',
                  )}>
                    {l.message}
                  </span>
                </div>
              ))}
            </ScrollShadow>

            {__view_lines.length === 0 && (
              <div className="pointer-events-none absolute inset-0 grid place-items-center" style={{ fontFamily: 'var(--font-sans)' }}>
                <div className="flex flex-col items-center gap-2 text-foreground/40">
                  <Command size={28} weight="Linear" color="rgba(255,255,255,0.4)" />
                  <p className="text-[14px]">{(testing?.enabled || dev?.enabled) ? 'Waiting for in-scope loader sessions…' : 'Testing & development mode are off.'}</p>
                </div>
              </div>
            )}

            {unseen > 0 && (
              <div className="pointer-events-none absolute inset-x-0 bottom-3 z-10 flex justify-center">
                <button
                  onClick  ={jump_to_bottom}
                  className="pointer-events-auto inline-flex items-center gap-1.5 h-7 pl-2.5 pr-3 rounded-full bg-white/[0.08] backdrop-blur-md border border-white/[0.14] text-foreground/90 text-[12px] font-medium shadow-lg shadow-black/40 transition-colors hover:bg-white/[0.14]"
                >
                  <AltArrowDown size={13} weight="Linear" color="currentColor" />
                  {unseen} new {unseen === 1 ? 'log' : 'logs'}
                </button>
              </div>
            )}
          </div>

        </Card.Content>
      </Card>

      {/* ───────── pending "update now?" modal ───────── */}
      <AppModal
        state={__pending_modal}
        title="Loader update available"
        size="md"
        footer={
          <div className="flex gap-2">
            <Button slot="close" variant="secondary">Later</Button>
            {status?.pending && (
              <Button
                variant="primary"
                isDisabled={busy === `promote:${status.pending.version}`}
                onPress={() => { const v = status!.pending!.version; void make_live('promote', v).then(ok => { if (ok) __pending_modal.close() }) }}
              >
                {busy === `promote:${status.pending.version}` ? 'Updating…' : 'Update now'}
              </Button>
            )}
          </div>
        }
      >
        {status?.pending && (
          <div className="space-y-2 text-[13px]">
            <p className="text-foreground/80">A new loader version is ready to go live.</p>
            <div className="grid grid-cols-[120px_1fr] gap-x-4 gap-y-1.5 text-foreground/60">
              <span className="text-foreground/40">Version</span><span className="tabular-nums">{status.pending.version}</span>
              <span className="text-foreground/40">Build at</span><span className="tabular-nums">{fmt_ts(status.pending.created_at)}</span>
              <span className="text-foreground/40">Size</span><span className="tabular-nums">{fmt_kb(status.pending.size_bytes)}</span>
              <span className="text-foreground/40">Current live</span><span className="tabular-nums">{live_version ?? '—'}</span>
            </div>
            <p className="text-foreground/45">Promoting swaps the served loader and bumps the min-version gate — new executions fetch it; in-flight sessions are unaffected.</p>
          </div>
        )}
      </AppModal>

      {/* ───────── per-version Details modal ───────── */}
      <AppModal
        state={__detail_modal}
        title={detail ? `Loader v${detail.version}` : 'Loader build'}
        size="lg"
        footer={<Button slot="close" variant="secondary">Close</Button>}
      >
        {detail && (
          <div className="space-y-5 text-[13px]">

            <div className="grid grid-cols-[130px_1fr] gap-x-4 gap-y-1.5 text-foreground/60">
              <span className="text-foreground/40">Status</span>
              <span><Chip size="sm" variant="soft" color={__status_color[detail.status]}>{detail.status === 'live' ? 'Current' : detail.status}</Chip></span>
              <span className="text-foreground/40">Build at</span><span className="tabular-nums">{fmt_ts(detail.created_at)}</span>
              <span className="text-foreground/40">Size</span><span className="tabular-nums">{fmt_kb(detail.size_bytes)}</span>
              <span className="text-foreground/40">SHA-256</span><span className="font-mono break-all text-foreground/70">{detail.sha256}</span>
              <span className="text-foreground/40">Target API URL</span><span className="font-mono text-foreground/70">{__TARGET_API_URL}</span>
            </div>

            {/* editable note */}
            <div className="space-y-1.5">
              <label className="text-[12px] text-foreground/50">Loader note</label>
              <Input
                value      ={note_draft}
                onChange   ={e => set_note_draft((e as React.ChangeEvent<HTMLInputElement>).target.value)}
                placeholder="e.g. anti-tamper fix, base_url bump…"
                aria-label ="Loader note"
                className  ="w-full bg-white/[0.06] hover:bg-white/[0.08]"
              />
              <div className="flex justify-end">
                <Button size="sm" variant="secondary" isDisabled={busy === `note:${detail.version}` || note_draft === (detail.note ?? '')} onPress={() => save_note()}>
                  {busy === `note:${detail.version}` ? 'Saving…' : 'Save note'}
                </Button>
              </div>
            </div>

            {/* actions */}
            <div className="flex flex-wrap gap-2 border-t border-white/[0.06] pt-4">
              {detail.status === 'pending' && (
                <Button size="sm" variant="primary" isDisabled={busy === `promote:${detail.version}`} onPress={() => void make_live('promote', detail.version).then(ok => { if (ok) __detail_modal.close() })}>
                  {busy === `promote:${detail.version}` ? 'Updating…' : 'Promote (go live)'}
                </Button>
              )}
              {detail.status === 'archived' && (
                <Button size="sm" variant="primary" isDisabled={busy === `revert:${detail.version}`} onPress={() => void make_live('revert', detail.version).then(ok => { if (ok) __detail_modal.close() })}>
                  {busy === `revert:${detail.version}` ? 'Reverting…' : 'Revert to this'}
                </Button>
              )}
              <Button size="sm" variant="secondary" isDisabled={busy === 'rebuild'} onPress={() => void rebuild()}>
                {busy === 'rebuild' ? 'Rebuilding…' : 'Rebuild loader'}
              </Button>
            </div>

          </div>
        )}
      </AppModal>

      {/* ───────── Luraph settings modal (development mode) ───────── */}
      <DevLuraphModal
        state ={__luraph_modal}
        value ={dev?.luraph_options ?? {}}
        busy  ={busy === 'luraph'}
        onSave={save_luraph}
      />

    </div>
  )

}
