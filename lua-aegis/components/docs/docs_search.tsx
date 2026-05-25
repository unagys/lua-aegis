'use client'

// - Vercel-style command palette for the docs navbar.                                                - \\
// -   • No query → a hand-picked list of beginner-friendly pages (install, first API call, bot, etc).- \\
// -   • Query  → fuzzy match over the build-time index (lib/docs_search_index.ts) which carries the   - \\
// -                title, description, every h2/h3 heading, and ~4 KB of body text per docs page.      - \\
// - Each result row shows the matching snippet (the chunk of body text around the query) under the    - \\
// - page title so the user can see WHY the page was returned, not just that it was.                    - \\
// - Keyboard: ⌘K / Ctrl+K opens, Esc closes, ↑/↓ + Enter navigate.                                     - \\
import { useCallback,
         useEffect,
         useMemo,
         useRef,
         useState }                  from 'react'
import { createPortal }              from 'react-dom'
import { useRouter }                 from 'next/navigation'
import { IconSearch,
         IconFileText }              from './docs_icons'
import { __docs_nav }                from '@/lib/docs_nav'
import { __docs_search_index }       from '@/lib/docs_search_index'
import type { docs_search_entry }    from '@/lib/docs_search_index'

// - curated beginner picks. ordered the same way someone new should encounter them. - \\
const __beginner_hrefs = [
  '/docs',
  '/docs/get-started',
  '/docs/discord-bot',
  '/docs/user-manual/projects',
  '/docs/user-manual/whitelisting',
  '/docs/user-manual/faq',
] as const

interface display_row {
  href       : string
  title      : string
  group      : string
  snippet   ?: string
}

// - lookup: href → group label (User Manual / Get Started / API Reference). pulled from the same    - \\
// - sidebar nav data so labels stay in sync without duplicating them in the index.                   - \\
const __group_for: Record<string, string> = (() => {
  const __m: Record<string, string> = {}
  for (const __g of __docs_nav) {
    for (const __i of __g.items) {
      const [__h] = __i.href.split('#')
      __m[__h] = __g.title
    }
  }
  return __m
})()

function __platform_meta(): 'cmd' | 'ctrl' {
  if (typeof navigator === 'undefined') return 'ctrl'
  return /Mac|iPod|iPhone|iPad/.test(navigator.platform) ? 'cmd' : 'ctrl'
}

// - extract a short context window around the first occurrence of the query inside text. returns    - \\
// - null when the text doesn't contain the query at all.                                              - \\
function __find_snippet(__text: string, __q: string): string | null {
  if (!__text || !__q) return null
  const __idx = __text.toLowerCase().indexOf(__q.toLowerCase())
  if (__idx < 0) return null
  const __start  = Math.max(0, __idx - 40)
  const __end    = Math.min(__text.length, __idx + __q.length + 80)
  let   __s      = __text.slice(__start, __end)
  if (__start > 0) __s = '… ' + __s
  if (__end < __text.length) __s = __s + ' …'
  return __s
}

// - rank: higher score = better match. title > description > heading > body. - \\
function __score(__e: docs_search_entry, __q: string): number {
  const __ql = __q.toLowerCase()
  let __s = 0
  if (__e.title      .toLowerCase().includes(__ql)) __s += 100
  if (__e.description.toLowerCase().includes(__ql)) __s += 50
  for (const __h of __e.headings) {
    if (__h.toLowerCase().includes(__ql)) { __s += 25; break }
  }
  if (__e.text.toLowerCase().includes(__ql)) __s += 10
  return __s
}

export function DocsSearch() {

  const router                  = useRouter()
  const [open,    set_open]     = useState(false)
  const [query,   set_query]    = useState('')
  const [active,  set_active]   = useState(0)
  const [meta,    set_meta]     = useState<'cmd' | 'ctrl'>('cmd')
  const [mounted, set_mounted]  = useState(false)
  const input_ref               = useRef<HTMLInputElement | null>(null)

  useEffect(() => {
    set_meta(__platform_meta())
    set_mounted(true)
  }, [])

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

  useEffect(() => {
    if (open) {
      set_query('')
      set_active(0)
      requestAnimationFrame(() => input_ref.current?.focus())
    }
  }, [open])

  // - default suggestions: hand-picked list, in the order beginners should hit them. - \\
  const suggestions = useMemo<display_row[]>(() => {
    const __by_href = new Map(__docs_search_index.map((e) => [e.href, e]))
    const __out: display_row[] = []
    for (const __h of __beginner_hrefs) {
      const __e = __by_href.get(__h)
      if (__e) __out.push({ href: __e.href, title: __e.title, group: __group_for[__e.href] ?? '' })
    }
    return __out
  }, [])

  // - search: rank index entries by title/description/heading/body match. attach a snippet when the - \\
  // - hit came from the body so the operator sees WHERE the match lives.                             - \\
  const results = useMemo<display_row[]>(() => {

    const __q = query.trim()
    if (!__q) return suggestions

    const __scored: { e: docs_search_entry; score: number }[] = []
    for (const __e of __docs_search_index) {
      const __s = __score(__e, __q)
      if (__s > 0) __scored.push({ e: __e, score: __s })
    }
    __scored.sort((a, b) => b.score - a.score)

    return __scored.slice(0, 20).map(({ e }) => ({
      href   : e.href,
      title  : e.title,
      group  : __group_for[e.href] ?? '',
      snippet: __find_snippet(e.text, __q) ?? undefined,
    }))

  }, [query, suggestions])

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
      {/* - DESKTOP TRIGGER - */}
      <button
        type     ="button"
        onClick  ={() => set_open(true)}
        aria-label="Search documentation (⌘K)"
        className="hidden md:flex h-9 w-72 items-center gap-2.5 rounded-md border border-separator bg-default/50 pl-3 pr-1.5 text-left text-[13.5px] text-foreground/55 hover:bg-default hover:border-foreground/20 hover:text-foreground/70 transition-colors"
      >
        <IconSearch size={14} className="shrink-0" />
        <span className="flex-1">Search Documentation</span>
        <span className="inline-flex items-center gap-0.5 rounded-sm border border-separator bg-background/80 px-1.5 py-0.75 font-sans text-[11px] text-foreground/60">
          {meta === 'cmd' ? '⌘' : 'Ctrl'} K
        </span>
      </button>

      {/* - MOBILE TRIGGER - */}
      <button
        type     ="button"
        onClick  ={() => set_open(true)}
        aria-label="Search documentation"
        className="md:hidden inline-flex h-9 w-9 items-center justify-center rounded-md text-foreground/75 hover:bg-default hover:text-foreground transition-colors"
      >
        <IconSearch size={16} />
      </button>

      {/* - PALETTE OVERLAY - */}
      {open && mounted && createPortal(
        <div
          className="fixed inset-0 z-[100] flex items-center justify-center px-4 bg-black/55"
          role     ="dialog"
          aria-modal="true"
          aria-label="Search documentation"
          onClick  ={(e) => { if (e.target === e.currentTarget) set_open(false) }}
        >
          <div className="w-full max-w-2xl overflow-hidden rounded-xl border border-separator bg-surface shadow-2xl">

            {/* INPUT ROW */}
            <div className="flex items-center gap-3 border-b border-separator px-4 py-3.5">
              <IconSearch size={16} className="shrink-0 text-foreground/60" />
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
                {query.trim() ? 'Results' : 'Start here'}
              </p>

              {results.length === 0 && (
                <p className="px-2 py-6 text-center text-[13px] text-foreground/60">
                  No matches for &ldquo;{query}&rdquo;.
                </p>
              )}

              {results.map((s, i) => {
                const is_active = i === active
                return (
                  <button
                    key       ={s.href}
                    type      ="button"
                    onMouseEnter={() => set_active(i)}
                    onClick   ={() => go(s.href)}
                    className ={`flex w-full items-start gap-3 rounded-md px-2.5 py-2.5 text-left transition-colors ${
                      is_active
                        ? 'bg-default text-foreground'
                        : 'text-foreground/85 hover:bg-default/60'
                    }`}
                  >
                    <IconFileText size={16} className="shrink-0 mt-0.5 text-foreground/70" />
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center justify-between gap-3">
                        <span className="truncate text-[14px]">{s.title}</span>
                        {s.group && (
                          <span className="shrink-0 text-[11.5px] text-foreground/45">
                            {s.group}
                          </span>
                        )}
                      </div>
                      {s.snippet && (
                        <p className="mt-1 line-clamp-2 text-[12.5px] text-foreground/55">
                          {s.snippet}
                        </p>
                      )}
                    </div>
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
