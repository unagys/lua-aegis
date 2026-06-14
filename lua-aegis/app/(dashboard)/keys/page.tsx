'use client'

// - lua-aegis keys + hwid management page - \\
import { useState } from 'react'
import { cn }       from '@/lib/utils'

// !!! TYPES !!! \\

// - simplified status set. `no_hwid` + `assigned` are HWID-derived; `expired` + `banned` are key-      -\\
// -  state markers. dropped the old `active` (folded into `assigned`) and `paused` (unused).            -\\
type key_status = 'no_hwid' | 'assigned' | 'expired' | 'banned'

interface license_key {
  id        : string
  key       : string
  label     : string
  status    : key_status
  hwid      : string | null
  expires_at: string | null
  executions: number
  created_at: string
}

interface hwid_entry {
  hwid      : string
  linked_key: string
  label     : string
  status    : 'active' | 'banned'
  banned_at?: string
  last_seen : string
}

// !!! MOCK DATA !!! \\

const __mock_keys: license_key[] = [
  { id: '1', key: 'AEGIS-4F2A-9B1C-D3E8', label: 'Delta',          status: 'assigned', hwid: 'HW-a1b2c3d4', expires_at: '20 Aug 2026', executions: 1_832, created_at: '10 Jan 2026' },
  { id: '2', key: 'AEGIS-7K9L-2M4N-P0Q5', label: 'VortexPlayer',   status: 'assigned', hwid: 'HW-e5f6g7h8', expires_at: '15 Jul 2026', executions: 642,   created_at: '02 Feb 2026' },
  { id: '3', key: 'AEGIS-R1S2-T3U4-V5W6', label: 'NovaSyncer',     status: 'expired',  hwid: 'HW-i9j0k1l2', expires_at: '01 Apr 2026', executions: 4_210, created_at: '01 Apr 2025' },
  { id: '4', key: 'AEGIS-X7Y8-Z9A0-B1C2', label: 'ShadowExecutor', status: 'banned',   hwid: 'HW-m3n4o5p6', expires_at: '30 Dec 2026', executions: 72,    created_at: '18 Mar 2026' },
  { id: '5', key: 'AEGIS-D3E4-F5G6-H7I8', label: 'PixelRunner',    status: 'no_hwid',  hwid: null,          expires_at: '11 Oct 2026', executions: 0,     created_at: '20 Apr 2026' },
  { id: '6', key: 'AEGIS-J9K0-L1M2-N3O4', label: 'CloudBypass',    status: 'assigned', hwid: 'HW-q7r8s9t0', expires_at: '03 Jun 2026', executions: 299,   created_at: '25 Feb 2026' },
  { id: '7', key: 'AEGIS-P5Q6-R7S8-T9U0', label: 'RaptorSync',     status: 'assigned', hwid: 'HW-u1v2w3x4', expires_at: '28 Sep 2026', executions: 977,   created_at: '14 Mar 2026' },
]

const __mock_hwids: hwid_entry[] = [
  { hwid: 'HW-a1b2c3d4', linked_key: 'AEGIS-4F2A-9B1C-D3E8', label: 'Delta',          status: 'active', last_seen: '2 min ago'  },
  { hwid: 'HW-e5f6g7h8', linked_key: 'AEGIS-7K9L-2M4N-P0Q5', label: 'VortexPlayer',   status: 'active', last_seen: '18 min ago' },
  { hwid: 'HW-i9j0k1l2', linked_key: 'AEGIS-R1S2-T3U4-V5W6', label: 'NovaSyncer',     status: 'active', last_seen: '3h ago'     },
  { hwid: 'HW-m3n4o5p6', linked_key: 'AEGIS-X7Y8-Z9A0-B1C2', label: 'ShadowExecutor', status: 'banned', banned_at: '10 Apr 2026', last_seen: '10 Apr 2026' },
  { hwid: 'HW-q7r8s9t0', linked_key: 'AEGIS-J9K0-L1M2-N3O4', label: 'CloudBypass',    status: 'active', last_seen: '5h ago'     },
  { hwid: 'HW-u1v2w3x4', linked_key: 'AEGIS-P5Q6-R7S8-T9U0', label: 'RaptorSync',     status: 'active', last_seen: '1h ago'     },
]

// !!! HELPERS !!! \\

/**
 * @description copy-to-clipboard button
 * @param {{ text: string }} props
 * @returns {JSX.Element}
 */
function CopyButton({ text }: { text: string }) {
  const [copied, set_copied] = useState(false)
  return (
    <button
      aria-label={copied ? 'Copied' : 'Copy'}
      onClick={() => { navigator.clipboard.writeText(text).then(() => { set_copied(true); setTimeout(() => set_copied(false), 1800) }).catch(() => {}) }}
      className="flex items-center justify-center w-6 h-6 rounded-lg text-foreground/20 hover:text-foreground/60 hover:bg-foreground/[0.06] transition-all shrink-0"
    >
      {copied ? (
        <svg width="12" height="12" viewBox="0 0 12 12" fill="none">
          <path d="M2 6L4.5 8.5L10 3" stroke="#4ade80" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"/>
        </svg>
      ) : (
        <svg width="12" height="12" viewBox="0 0 12 12" fill="none">
          <rect x="4" y="4" width="7" height="7" rx="1.5" stroke="currentColor" strokeWidth="1.3"/>
          <path d="M3 8H2C1.45 8 1 7.55 1 7V2C1 1.45 1.45 1 2 1H7C7.55 1 8 1.45 8 2V3" stroke="currentColor" strokeWidth="1.3"/>
        </svg>
      )}
    </button>
  )
}

/**
 * @description key status badge
 * @param {{ status: key_status }} props
 * @returns {JSX.Element}
 */
function KeyStatusBadge({ status }: { status: key_status }) {
  const map: Record<key_status, { label: string; cls: string }> = {
    no_hwid : { label: 'No HWID',  cls: 'text-foreground/40   bg-foreground/[0.05]  border-foreground/[0.1]'     },
    assigned: { label: 'Assigned', cls: 'text-emerald-400 bg-emerald-500/10 border-emerald-500/25' },
    expired : { label: 'Expired',  cls: 'text-amber-400  bg-amber-500/10  border-amber-500/25'    },
    banned  : { label: 'Banned',   cls: 'text-red-400    bg-red-500/10    border-red-500/25'      },
  }
  const { label, cls } = map[status]
  return (
    <span className={cn('inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-medium border', cls)}>
      {label}
    </span>
  )
}

// !!! PAGE !!! \\

/**
 * @description keys + HWID management page
 * @returns {JSX.Element}
 */
export default function KeysPage() {
  const [keys_search,  set_keys_search]  = useState('')
  const [keys_filter,  set_keys_filter]  = useState<'all' | key_status>('all')
  const [hwids,        set_hwids]        = useState(__mock_hwids)
  const [active_tab,   set_active_tab]   = useState<'licenses' | 'hwid'>('licenses')

  const filtered_keys = __mock_keys.filter(k => {
    const match_filter = keys_filter === 'all' || k.status === keys_filter
    const match_search = !keys_search || k.label.toLowerCase().includes(keys_search.toLowerCase()) || k.key.includes(keys_search)
    return match_filter && match_search
  })

  const toggle_ban = (hwid: string) => {
    set_hwids(prev => prev.map(h =>
      h.hwid === hwid ? { ...h, status: h.status === 'banned' ? 'active' : 'banned' } : h,
    ))
  }

  return (
    <div className="space-y-5">

      {/* - inner tabs - */}
      <div className="flex items-center gap-0.5 p-0.5 w-fit rounded-xl border border-foreground/[0.08] bg-foreground/[0.02]">
        {([
          { id: 'licenses', label: 'Licenses'     },
          { id: 'hwid',     label: 'HWID Manager' },
        ] as const).map(t => (
          <button
            key={t.id}
            onClick={() => set_active_tab(t.id)}
            className={cn(
              'px-4 py-2 rounded-[10px] text-sm font-medium transition-all duration-150',
              active_tab === t.id ? 'bg-surface text-foreground shadow-sm' : 'text-foreground/35 hover:text-foreground/60',
            )}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* !!! LICENSES !!! */}
      {active_tab === 'licenses' && (
        <div className="space-y-4">
          <div className="flex items-center gap-2.5">
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" className="text-foreground/45">
              <circle cx="6" cy="8" r="3.5" stroke="currentColor" strokeWidth="1.3"/>
              <path d="M9.5 8H14M12 6.5V8" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round"/>
            </svg>
            <span className="text-[15px] font-semibold text-foreground/80" style={{ letterSpacing: '-0.3px' }}>
              Licenses
            </span>
            <span className="ml-1 text-[11px] text-foreground/25 px-2 py-0.5 rounded-full border border-foreground/[0.07] bg-foreground/[0.03]">
              {__mock_keys.length} total
            </span>
          </div>

          {/* - search + filter - */}
          <div className="flex items-center gap-2 flex-wrap">
            <div className="relative flex-1 min-w-[200px]">
              <svg className="absolute left-3 top-1/2 -translate-y-1/2 text-foreground/25" width="13" height="13" viewBox="0 0 13 13" fill="none">
                <circle cx="5.5" cy="5.5" r="4" stroke="currentColor" strokeWidth="1.4"/>
                <path d="M9 9L12 12" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round"/>
              </svg>
              <input
                type="text"
                value={keys_search}
                onChange={e => set_keys_search(e.target.value)}
                placeholder="Search by label or key…"
                className="w-full bg-foreground/[0.04] border border-foreground/[0.08] rounded-xl pl-9 pr-4 py-2.5 text-[13px] text-foreground/80 placeholder:text-foreground/20 outline-none focus:border-foreground/[0.18] transition-colors"
              />
            </div>
            <div className="flex items-center gap-0.5 p-0.5 rounded-xl border border-foreground/[0.08] bg-foreground/[0.02]">
              {(['all', 'no_hwid', 'assigned', 'expired', 'banned'] as const).map(f => (
                <button
                  key={f}
                  onClick={() => set_keys_filter(f)}
                  className={cn(
                    'px-2.5 py-1.5 rounded-[10px] text-xs font-medium transition-all duration-150',
                    keys_filter === f ? 'bg-surface text-foreground shadow-sm' : 'text-foreground/35 hover:text-foreground/60',
                  )}
                >
                  {f === 'no_hwid' ? 'No HWID' : f === 'all' ? 'All' : f[0].toUpperCase() + f.slice(1)}
                </button>
              ))}
            </div>
          </div>

          {/* - key table - */}
          <div className="rounded-2xl border border-foreground/[0.07] bg-surface overflow-hidden">
            <div className="grid grid-cols-[1fr_auto_auto_auto_auto] gap-4 px-5 py-2.5 border-b border-foreground/[0.05]">
              <span className="text-[11px] text-foreground/20 font-medium uppercase tracking-wider">Key / Label</span>
              <span className="text-[11px] text-foreground/20 font-medium uppercase tracking-wider hidden sm:block">HWID</span>
              <span className="text-[11px] text-foreground/20 font-medium uppercase tracking-wider hidden md:block">Expires</span>
              <span className="text-[11px] text-foreground/20 font-medium uppercase tracking-wider">Status</span>
              <span className="text-[11px] text-foreground/20 font-medium uppercase tracking-wider">Exec</span>
            </div>
            {filtered_keys.length === 0 ? (
              <div className="px-5 py-10 text-center">
                <p className="text-[13px] text-foreground/20">No licenses match your filter.</p>
              </div>
            ) : (
              <div className="divide-y divide-foreground/[0.03]">
                {filtered_keys.map(k => (
                  <div key={k.id} className="grid grid-cols-[1fr_auto_auto_auto_auto] gap-4 items-center px-5 py-3.5 hover:bg-foreground/[0.02] transition-colors">
                    <div className="min-w-0">
                      <p className="text-[13px] font-medium text-foreground/80 truncate">{k.label}</p>
                      <div className="flex items-center gap-1.5 mt-0.5">
                        <span className="text-[11px] text-foreground/25 font-mono">{k.key.slice(0, 10)}••••-••••</span>
                        <CopyButton text={k.key} />
                      </div>
                    </div>
                    <div className="hidden sm:block">
                      {k.hwid
                        ? <span className="text-[12px] text-foreground/40 font-mono">{k.hwid}</span>
                        : <span className="text-[12px] text-foreground/18 italic">Not bound</span>
                      }
                    </div>
                    <span className="text-[12px] text-foreground/35 hidden md:block tabular-nums">{k.expires_at ?? '—'}</span>
                    <KeyStatusBadge status={k.status} />
                    <span className="text-[13px] text-foreground/50 font-medium tabular-nums text-right">{k.executions.toLocaleString()}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* !!! HWID !!! */}
      {active_tab === 'hwid' && (
        <div className="space-y-4">
          <div className="flex items-center gap-2.5">
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" className="text-foreground/45">
              <rect x="2" y="4" width="12" height="9" rx="1.5" stroke="currentColor" strokeWidth="1.3"/>
              <path d="M5 4V3a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v1" stroke="currentColor" strokeWidth="1.3"/>
              <path d="M7 8h2M5 10h6" stroke="currentColor" strokeOpacity="0.67" strokeWidth="1.1" strokeLinecap="round"/>
            </svg>
            <span className="text-[15px] font-semibold text-foreground/80" style={{ letterSpacing: '-0.3px' }}>
              HWID Manager
            </span>
            <span className="ml-1 text-[11px] text-foreground/25 px-2 py-0.5 rounded-full border border-foreground/[0.07] bg-foreground/[0.03]">
              {hwids.length} registered
            </span>
          </div>

          <div className="rounded-2xl border border-foreground/[0.07] bg-surface overflow-hidden">
            <div className="grid grid-cols-[1fr_auto_auto_auto] gap-4 px-5 py-2.5 border-b border-foreground/[0.05]">
              <span className="text-[11px] text-foreground/20 font-medium uppercase tracking-wider">HWID / Label</span>
              <span className="text-[11px] text-foreground/20 font-medium uppercase tracking-wider hidden sm:block">Last seen</span>
              <span className="text-[11px] text-foreground/20 font-medium uppercase tracking-wider">Status</span>
              <span className="text-[11px] text-foreground/20 font-medium uppercase tracking-wider">Actions</span>
            </div>
            <div className="divide-y divide-foreground/[0.03]">
              {hwids.map(h => (
                <div key={h.hwid} className="grid grid-cols-[1fr_auto_auto_auto] gap-4 items-center px-5 py-3.5 hover:bg-foreground/[0.02] transition-colors">
                  <div className="min-w-0">
                    <p className="text-[13px] font-medium text-foreground/75 truncate">{h.label}</p>
                    <div className="flex items-center gap-1.5 mt-0.5">
                      <span className="text-[11px] text-foreground/25 font-mono">{h.hwid}</span>
                      <CopyButton text={h.hwid} />
                    </div>
                  </div>
                  <span className="text-[12px] text-foreground/30 hidden sm:block">{h.last_seen}</span>
                  <span className={cn(
                    'inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-medium border',
                    h.status === 'active'
                      ? 'text-emerald-400 bg-emerald-500/10 border-emerald-500/25'
                      : 'text-red-400 bg-red-500/10 border-red-500/25',
                  )}>
                    {h.status === 'active' ? 'Active' : 'Banned'}
                  </span>
                  <button
                    onClick={() => toggle_ban(h.hwid)}
                    className={cn(
                      'text-[12px] font-medium px-3 py-1.5 rounded-lg border transition-all duration-150',
                      h.status === 'active'
                        ? 'text-red-400 border-red-500/20 bg-red-500/[0.06] hover:bg-red-500/10'
                        : 'text-emerald-400 border-emerald-500/20 bg-emerald-500/[0.06] hover:bg-emerald-500/10',
                    )}
                  >
                    {h.status === 'active' ? 'Ban' : 'Unban'}
                  </button>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

    </div>
  )
}
