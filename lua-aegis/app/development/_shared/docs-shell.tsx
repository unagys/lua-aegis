'use client'

import Link                              from 'next/link'
import { usePathname }                   from 'next/navigation'
import { useState }                      from 'react'
import {
  Routing, MagniferZoomIn, HamburgerMenu, CloseCircle,
}                                        from '@solar-icons/react'

// - docs-style shell for /development/*. left sidebar (categorized nav) + main pane. mirrors the     - \\
// - aesthetic of design-system docs (Primer / Radix / heroui). client component so the active route   - \\
// - can be highlighted via usePathname.                                                                 - \\
// -                                                                                                      - \\
// - /development/all bypasses the shell entirely (the merged-flow canvas owns the whole viewport).        - \\

interface NavItem {
  href      : string
  label     : string
  badge    ?: string
  badge_cls?: string
}

interface NavGroup {
  title : string
  items : NavItem[]
}

const __GROUPS: NavGroup[] = [
  {
    title: 'Getting started',
    items: [
      { href: '/development',                  label: 'Introduction' },
      { href: '/development/all',              label: 'All flows · one page', badge: 'mega', badge_cls: 'bg-yellow-500/15 text-yellow-300 ring-yellow-400/25' },
    ],
  },
  {
    title: 'Architecture',
    items: [
      { href: '/development/system-overview',  label: 'System overview' },
      { href: '/development/whitelist-flow',   label: 'Whitelist flow',  badge: 'v9', badge_cls: 'bg-emerald-500/15 text-emerald-300 ring-emerald-400/25' },
      { href: '/development/rewards-flow',     label: 'Rewards flow' },
      { href: '/development/bot-flow',         label: 'Discord bot flows' },
    ],
  },
  {
    title: 'Reference',
    items: [
      { href: '/development/defense-catalog',  label: 'Anti-bypass catalog' },
      { href: '/development/data-model',       label: 'Data model' },
      { href: '/development/deployment',       label: 'Deployment topology' },
    ],
  },
  {
    title: 'Direction',
    items: [
      { href: '/development/roadmap',          label: 'Goal & roadmap' },
    ],
  },
]

/**
 * @description docs-style shell with persistent left sidebar + scrollable main pane.
 *   /development/all opts out of the shell so the merged-flow canvas owns the viewport.
 * @param children - the active page content
 * @returns the rendered shell or the bare child (for /all)
 */
export function DevDocsShell({ children }: { children: React.ReactNode }) {

  const pathname        = usePathname()
  const [open, set_open] = useState(false)

  // - opt-out: /all is the giant merged canvas, no chrome - \\
  if (pathname === '/development/all') return <>{children}</>

  return (
    <div className="relative flex min-h-screen bg-[#0a0a0c] text-white">

      {/* !!! desktop sidebar !!! */}
      <aside className="hidden md:flex sticky top-0 h-screen w-64 shrink-0 flex-col border-r border-white/5 bg-[#0a0a0c]/95 backdrop-blur-sm">
        <__SidebarBody pathname={pathname} />
      </aside>

      {/* !!! mobile top bar !!! */}
      <header className="md:hidden fixed top-0 inset-x-0 z-40 flex items-center justify-between border-b border-white/8 bg-[#0a0a0c]/90 backdrop-blur px-4 py-3">
        <Link href="/development" className="flex items-center gap-2">
          <div className="flex size-7 items-center justify-center rounded-lg bg-linear-to-b from-violet-500/30 to-violet-700/10 ring-1 ring-violet-400/30">
            <Routing size={14} color="rgb(196 181 253)" weight="Bold" />
          </div>
          <span className="text-[13px] font-semibold tracking-tight">lua-aegis · dev</span>
        </Link>
        <button
          type      ="button"
          aria-label="open navigation"
          onClick   ={() => set_open(true)}
          className ="flex size-8 items-center justify-center rounded-lg ring-1 ring-white/10 hover:ring-white/25 transition-all"
        >
          <HamburgerMenu size={16} color="rgba(255,255,255,0.85)" weight="Bold" />
        </button>
      </header>

      {/* !!! mobile drawer !!! */}
      {open && (
        <div
          role     ="dialog"
          aria-modal="true"
          className="md:hidden fixed inset-0 z-50"
        >
          <div
            onClick  ={() => set_open(false)}
            className="absolute inset-0 bg-black/70 backdrop-blur-sm"
          />
          <aside className="absolute inset-y-0 left-0 w-72 bg-[#0a0a0c] border-r border-white/8 flex flex-col">
            <button
              type     ="button"
              aria-label="close navigation"
              onClick  ={() => set_open(false)}
              className="absolute top-3 right-3 flex size-8 items-center justify-center rounded-lg ring-1 ring-white/10 hover:ring-white/25"
            >
              <CloseCircle size={16} color="rgba(255,255,255,0.85)" weight="Bold" />
            </button>
            <__SidebarBody pathname={pathname} on_navigate={() => set_open(false)} />
          </aside>
        </div>
      )}

      {/* !!! main content !!! */}
      <main className="flex-1 min-w-0 pt-14 md:pt-0">
        {children}
      </main>

    </div>
  )

}

// - extracted so desktop + mobile drawer share the exact same structure - \\
function __SidebarBody({ pathname, on_navigate }: { pathname: string; on_navigate?: () => void }) {
  return (
    <div className="flex h-full flex-col px-4 py-5 overflow-y-auto">

      {/* !!! brand + tagline !!! */}
      <Link href="/development" onClick={on_navigate} className="mb-5 flex items-center gap-2.5 group">
        <div className="flex size-8 items-center justify-center rounded-lg bg-linear-to-b from-violet-500/30 to-violet-700/10 ring-1 ring-violet-400/30 shadow-[0_0.5px_0_#ffffff35,0_2px_4px_#00000090_inset]">
          <Routing size={15} color="rgb(196 181 253)" weight="Bold" />
        </div>
        <div className="flex flex-col leading-tight min-w-0">
          <span className="text-[13px] font-semibold tracking-tight text-white truncate">lua-aegis · dev</span>
          <span className="text-[10px] text-white/40 font-mono truncate">production 404-gated</span>
        </div>
      </Link>

      {/* !!! search (visual placeholder) !!! */}
      <div className="relative mb-5">
        <MagniferZoomIn
          size      ={13}
          color     ="rgba(255,255,255,0.4)"
          weight    ="Bold"
          className ="absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
        />
        <input
          type        ="search"
          placeholder ="Search docs…"
          className   ="w-full rounded-lg bg-white/[0.04] border border-white/8 px-7 py-1.5 text-[12px] text-white placeholder:text-white/30 focus:outline-none focus:border-violet-400/40 focus:bg-white/[0.06] transition-colors"
        />
        <kbd className="absolute right-2 top-1/2 -translate-y-1/2 px-1.5 py-0.5 rounded bg-white/[0.06] border border-white/10 text-[9px] font-mono text-white/40 pointer-events-none">
          ⌘K
        </kbd>
      </div>

      {/* !!! grouped nav !!! */}
      <nav className="flex flex-col gap-4 flex-1">
        {__GROUPS.map(group => (
          <div key={group.title}>
            <h3 className="text-[10px] uppercase tracking-[0.08em] text-white/35 font-semibold mb-1.5 px-1.5">
              {group.title}
            </h3>
            <ul className="flex flex-col gap-px">
              {group.items.map(item => {
                const active = pathname === item.href
                return (
                  <li key={item.href}>
                    <Link
                      href     ={item.href}
                      onClick  ={on_navigate}
                      className={[
                        'relative flex items-center justify-between rounded-md px-2.5 py-1.5 text-[13px] transition-colors',
                        active
                          ? 'bg-violet-500/12 text-violet-100 ring-1 ring-violet-400/20'
                          : 'text-white/65 hover:bg-white/[0.04] hover:text-white',
                      ].join(' ')}
                    >
                      {active && (
                        <span className="absolute left-0 top-1/2 -translate-y-1/2 h-4 w-0.5 rounded-full bg-violet-400" />
                      )}
                      <span className="truncate">{item.label}</span>
                      {item.badge && (
                        <span className={`text-[9px] font-mono px-1.5 py-0.5 rounded ring-1 ${item.badge_cls ?? 'bg-white/8 text-white/60 ring-white/15'} shrink-0`}>
                          {item.badge}
                        </span>
                      )}
                    </Link>
                  </li>
                )
              })}
            </ul>
          </div>
        ))}
      </nav>

      {/* !!! footer !!! */}
      <div className="mt-4 pt-4 border-t border-white/5">
        <p className="text-[10px] leading-relaxed text-white/35">
          Source of truth:<br />
          <code className="font-mono text-white/55">docs/reward-system-architecture.md</code>
        </p>
      </div>

    </div>
  )
}
