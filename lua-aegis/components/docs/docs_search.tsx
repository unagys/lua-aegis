'use client'

// - Vercel-style command palette for the docs navbar. trigger button in the navbar opens a centered - \\
// - modal with a search input, an Esc badge, and a list of suggestions sourced from __docs_nav.     - \\
// - keyboard: ⌘K / Ctrl+K opens, Esc closes, ↑/↓ + Enter to navigate the list.                       - \\
import { useCallback,
         useEffect,
         useMemo,
         useRef,
         useState }       from 'react'
import { createPortal }   from 'react-dom'
import { useRouter }      from 'next/navigation'
import { Magnifer,
         Book,
         Document }       from '@solar-icons/react'
import { __docs_nav }     from '@/lib/docs_nav'

interface suggestion {
  href : string
  label: string
  group: string
}

function __build_suggestions(): suggestion[] {

  const out: suggestion[] = []
  for (const group of __docs_nav) {
    for (const item of group.items) {
      out.push({ href: item.href, label: item.label, group: group.title })
    }
  }
  return out
}

function __platform_meta(): 'cmd' | 'ctrl' {
  if (typeof navigator === 'undefined') return 'ctrl'
  return /Mac|iPod|iPhone|iPad/.test(navigator.platform) ? 'cmd' : 'ctrl'
}

export function DocsSearch() {

  const router                  = useRouter()
  const [open,    set_open]     = useState(false)
  const [query,   set_query]    = useState('')
  const [active,  set_active]   = useState(0)
  const [meta,    set_meta]     = useState<'cmd' | 'ctrl'>('cmd')
  const [mounted, set_mounted]  = useState(false)
  const input_ref               = useRef<HTMLInputElement | null>(null)

  // - detect platform once on mount + flip the portal-ready flag once we're client-side. portal can - \\
  // - only run after mount because document doesn't exist during SSR.                                - \\
  useEffect(() => {
    set_meta(__platform_meta())
    set_mounted(true)
  }, [])

  // - global keybinding: ⌘K / Ctrl+K toggles, Esc closes. - \\
  useEffect(() => {

    const on_key = (e: KeyboardEvent) => {
      if ((e.key === 'k' || e.key === 'K') && (e.metaKey || e.ctrlKey)) {
        e.preventDefault()
        set_open((v) => !v)
        return
      }
      if (e.key === 'Escape' && open) {
        e.preventDefault()
        set_open(false)
      }
    }

    window.addEventListener('keydown', on_key)
    return () => window.removeEventListener('keydown', on_key)
  }, [open])

  // - focus input + reset state on open. - \\
  useEffect(() => {
    if (open) {
      set_query('')
      set_active(0)
      // - next-frame focus so the input is rendered before we focus it. - \\
      requestAnimationFrame(() => input_ref.current?.focus())
    }
  }, [open])

  const all = useMemo(() => __build_suggestions(), [])
  const results = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return all
    return all.filter((s) => s.label.toLowerCase().includes(q) || s.href.toLowerCase().includes(q))
  }, [query, all])

  // - keep active index inside the result range whenever results change. - \\
  useEffect(() => {
    if (active >= results.length) set_active(0)
  }, [results.length, active])

  const go = useCallback((href: string) => {
    set_open(false)
    router.push(href)
  }, [router])

  const on_input_key = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      set_active((i) => Math.min(i + 1, Math.max(0, results.length - 1)))
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      set_active((i) => Math.max(i - 1, 0))
    } else if (e.key === 'Enter') {
      e.preventDefault()
      const target = results[active]
      if (target) go(target.href)
    }
  }

  return (
    <>
      {/* - DESKTOP TRIGGER: Vercel-style pill — neutral grey bg, ⌘K badge tucked on the right. - */}
      <button
        type     ="button"
        onClick  ={() => set_open(true)}
        aria-label="Search documentation (⌘K)"
        className="hidden md:flex h-9 w-72 items-center gap-2.5 rounded-md border border-separator bg-default/50 pl-3 pr-1.5 text-left text-[13.5px] text-foreground/55 hover:bg-default hover:border-foreground/20 hover:text-foreground/70 transition-colors"
      >
        <Magnifer size={14} color="currentColor" weight="Linear" className="shrink-0" />
        <span className="flex-1">Search Documentation</span>
        <span className="inline-flex items-center gap-0.5 rounded-sm border border-separator bg-background/80 px-1.5 py-0.75 font-sans text-[11px] text-foreground/60">
          {meta === 'cmd' ? '⌘' : 'Ctrl'} K
        </span>
      </button>

      {/* - MOBILE TRIGGER: same intent, but icon-only so it fits next to the brand + hamburger. - */}
      <button
        type     ="button"
        onClick  ={() => set_open(true)}
        aria-label="Search documentation"
        className="md:hidden inline-flex h-9 w-9 items-center justify-center rounded-md text-foreground/75 hover:bg-default hover:text-foreground transition-colors"
      >
        <Magnifer size={16} color="currentColor" weight="Linear" />
      </button>

      {/* - PALETTE OVERLAY — portaled to <body> so the navbar's backdrop-blur doesn't promote it     - */}
      {/* - into a containing block (which would re-anchor `fixed inset-0` to the navbar instead of   - */}
      {/* - the viewport, parking the modal under the navbar).                                         - */}
      {open && mounted && createPortal(
        <div
          className="fixed inset-0 z-[100] flex items-center justify-center px-4 bg-background/70 backdrop-blur-sm"
          role     ="dialog"
          aria-modal="true"
          aria-label="Search documentation"
          onClick  ={(e) => { if (e.target === e.currentTarget) set_open(false) }}
        >
          <div className="w-full max-w-2xl overflow-hidden rounded-xl border border-separator bg-surface shadow-2xl">

            {/* INPUT ROW */}
            <div className="flex items-center gap-3 border-b border-separator px-4 py-3.5">
              <Magnifer size={16} color="currentColor" weight="Linear" className="shrink-0 text-foreground/60" />
              <input
                ref         ={input_ref}
                value       ={query}
                onChange    ={(e) => set_query(e.target.value)}
                onKeyDown   ={on_input_key}
                placeholder ="What are you searching for?"
                aria-label  ="Search query"
                className   ="flex-1 bg-transparent text-[14.5px] text-foreground placeholder:text-foreground/45 outline-none"
              />
              <button
                type     ="button"
                onClick  ={() => set_open(false)}
                aria-label="Close search"
                className="rounded border border-separator px-1.5 py-0.5 font-mono text-[10.5px] text-foreground/70 hover:bg-default transition-colors"
              >
                Esc
              </button>
            </div>

            {/* RESULTS */}
            <div className="max-h-[60vh] overflow-y-auto p-2">
              <p className="px-2 py-1.5 text-[12px] font-medium text-foreground/55">
                {query.trim() ? 'Results' : 'Suggestions'}
              </p>

              {results.length === 0 && (
                <p className="px-2 py-6 text-center text-[13px] text-foreground/60">
                  No matches for &ldquo;{query}&rdquo;.
                </p>
              )}

              {results.map((s, i) => {
                const is_anchor = s.href.includes('#')
                const Icon      = is_anchor ? Document : Book
                const is_active = i === active
                return (
                  <button
                    key       ={s.href}
                    type      ="button"
                    onMouseEnter={() => set_active(i)}
                    onClick   ={() => go(s.href)}
                    className ={`flex w-full items-center gap-3 rounded-md px-2.5 py-2.5 text-left text-[14px] transition-colors ${
                      is_active
                        ? 'bg-default text-foreground'
                        : 'text-foreground/85 hover:bg-default/60'
                    }`}
                  >
                    <Icon size={16} color="currentColor" weight="Linear" className="shrink-0 text-foreground/70" />
                    <span className="flex-1 truncate">{s.label}</span>
                    {s.group && (
                      <span className="shrink-0 text-[11.5px] text-foreground/45">
                        {s.group}
                      </span>
                    )}
                  </button>
                )
              })}
            </div>
          </div>
        </div>,
        document.body,
      )}
    </>
  )
}
