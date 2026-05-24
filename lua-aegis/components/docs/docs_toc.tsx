'use client'

// - "On this page" rail. decoupled from DocsSection by a window CustomEvent bus so each section is - \\
// - self-registering without needing a Context provider above it. avoids RSC quirks with top-level    - \\
// - createContext in mixed server/client trees.                                                       - \\
import { useEffect,
         useRef,
         useState }   from 'react'
import { usePathname } from 'next/navigation'
import { cn }         from '@/lib/utils'

interface toc_entry { id: string; title: string }

// - DocsSection dispatches this on mount; DocsToc listens. event-bus + module-level types only — no - \\
// - cross-component imports, no Provider required.                                                    - \\
export const __DOCS_TOC_EVENT = 'docs-toc:register'

export function docs_toc_emit(id: string, title: string): void {
  if (typeof window === 'undefined') return
  window.dispatchEvent(new CustomEvent(__DOCS_TOC_EVENT, { detail: { id, title } }))
}

export function DocsTocRail() {

  const pathname               = usePathname()
  const [entries, set_entries] = useState<toc_entry[]>([])
  const [active,  set_active]  = useState<string | null>(null)
  const known                  = useRef<Set<string>>(new Set())

  // - reset the rail on every route change. DocsShell renders this once at the layout level so it - \\
  // - does NOT remount on nav by itself; this effect simulates that.                              - \\
  useEffect(() => {
    known.current = new Set()
    set_entries([])

    const on_register = (ev: Event) => {
      const detail = (ev as CustomEvent<toc_entry>).detail
      if (!detail || known.current.has(detail.id)) return
      known.current.add(detail.id)
      set_entries(prev => [...prev, detail])
    }
    window.addEventListener(__DOCS_TOC_EVENT, on_register)
    return () => window.removeEventListener(__DOCS_TOC_EVENT, on_register)
  }, [pathname])

  useEffect(() => {
    const read = () => set_active(window.location.hash.replace(/^#/, '') || (entries[0]?.id ?? null))
    read()
    window.addEventListener('hashchange', read)
    window.addEventListener('scroll', read, { passive: true })
    return () => {
      window.removeEventListener('hashchange', read)
      window.removeEventListener('scroll', read)
    }
  }, [entries])

  if (entries.length < 2) return null

  return (
    <aside className="hidden xl:flex flex-col w-56 shrink-0 sticky top-14 max-h-[calc(100vh-3.5rem)] py-8 pl-8 self-start">
      <p className="pb-3 text-[12px] font-semibold text-foreground">
        On this page
      </p>
      <ul className="flex flex-col border-l border-separator">
        {entries.map(e => {
          const is_active = active === e.id
          return (
            <li key={e.id}>
              <a
                href     ={`#${e.id}`}
                className={cn(
                  'block -ml-px border-l py-1.5 pl-3 text-[12.5px] leading-snug transition-colors',
                  is_active
                    ? 'border-foreground text-foreground font-medium'
                    : 'border-transparent text-muted hover:text-foreground',
                )}
              >
                {e.title}
              </a>
            </li>
          )
        })}
      </ul>
    </aside>
  )
}
