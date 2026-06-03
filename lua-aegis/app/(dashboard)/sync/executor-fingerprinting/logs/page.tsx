'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { Input }        from '@hui-component/input'
import { Chip }         from '@hui-component/chip'
import { AltArrowDown } from '@solar-icons/react'

// - live operator dashboard for executor-fingerprint exec logs. polls the API every 3s, groups by    - \\
// - executor header (collapsible), filterable. 403 → restricted state (only the operator discord_id). - \\

interface exec_entry {
  ts             : number
  executor       : string
  outcome        : 'ok' | 'fail'
  code          ?: string
  reason        ?: string
  hwid_hash     ?: string
  roblox_user   ?: string
  script_id     ?: string
  ip_hash       ?: string
  loader_version?: number
}

const __POLL_MS = 3000

function fmt_ts(ms: number): string {

  try { return new Date(ms).toLocaleString() } catch { return String(ms) }

}

function entry_matches(e: exec_entry, q: string): boolean {

  if (!q) return true
  const __hay = [e.code, e.reason, e.hwid_hash, e.roblox_user, e.script_id, e.ip_hash, e.outcome, e.executor]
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
  const [collapsed, set_collapsed] = useState<Record<string, boolean>>({})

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

  useEffect(() => {

    void load()
    const __id = setInterval(() => void load(), __POLL_MS)
    return () => clearInterval(__id)

  }, [load])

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
    <div className="mx-auto w-full max-w-5xl px-4 py-8">

      <div>
        <h1 className="text-[22px] font-medium text-foreground tracking-[-0.5px]">Executor fingerprint logs</h1>
        <p className="mt-1 text-[13px] text-foreground/45">Every /init attempt, grouped by executor. Auto-updates every 3s.</p>
      </div>

      <div className="mt-5">
        <Input
          aria-label  ="Search logs"
          placeholder ="Search code / reason / hwid / roblox / script…"
          value       ={search}
          onChange    ={e => set_search(e.target.value)}
          fullWidth
        />
      </div>

      {error && <p className="mt-4 text-[13px] text-rose-400">{error}</p>}

      <div className="mt-5 space-y-3">

        {view.length === 0 && (
          <p className="py-10 text-center text-[14px] text-foreground/40">No executions logged yet.</p>
        )}

        {view.map(g => {
          const is_collapsed = collapsed[g.header] ?? false
          return (
            <div key={g.header} className="overflow-hidden rounded-xl border border-separator bg-white/[0.02]">

              <button
                onClick   ={() => set_collapsed(p => ({ ...p, [g.header]: !is_collapsed }))}
                className ="flex w-full items-center justify-between px-4 py-3 transition-colors hover:bg-white/[0.03]"
              >
                <span className="flex items-center gap-2 font-mono text-[13px] text-foreground/85">
                  <AltArrowDown size={14} className={`opacity-50 transition-transform ${is_collapsed ? '-rotate-90' : ''}`} />
                  {g.header}
                </span>
                <span className="text-[12px] text-foreground/40">{g.entries.length}</span>
              </button>

              {!is_collapsed && (
                <div className="border-t border-separator divide-y divide-separator/60">
                  {g.entries.map((e, i) => (
                    <div key={i} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2.5 text-[12px]">
                      <Chip size="sm" variant="soft" color={e.outcome === 'ok' ? 'success' : 'danger'}>
                        {e.outcome === 'ok' ? 'ok' : (e.code ?? 'fail')}
                      </Chip>
                      <span className="tabular-nums text-foreground/40">{fmt_ts(e.ts)}</span>
                      {e.reason && <span className="text-foreground/70">{e.reason}</span>}
                      {e.roblox_user && <span className="text-foreground/55">@{e.roblox_user}</span>}
                      {e.script_id && <span className="font-mono text-foreground/40">{e.script_id.slice(0, 8)}</span>}
                      {e.hwid_hash && <span className="font-mono text-foreground/30">hwid:{e.hwid_hash.slice(0, 10)}</span>}
                      {e.ip_hash && <span className="font-mono text-foreground/30">ip:{e.ip_hash.slice(0, 8)}</span>}
                      {typeof e.loader_version === 'number' && <span className="text-foreground/30">lv:{e.loader_version}</span>}
                    </div>
                  ))}
                </div>
              )}

            </div>
          )
        })}

      </div>

    </div>
  )

}
