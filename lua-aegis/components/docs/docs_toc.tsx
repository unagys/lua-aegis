'use client'

// - "On this page" rail. scans <article id="docs-article"> for h2/h3 elements (rehype-slug provides - \\
// - their ids during MDX compile) and tracks the currently-visible one via IntersectionObserver.    - \\
// - DOM-based rather than event-based — no per-section registration needed.                          - \\
import { useEffect,
         useState }       from 'react'
import { usePathname }    from 'next/navigation'
import { Copy,
         CodeFile,
         ChatRoundLine,
         CheckCircle }    from '@solar-icons/react'
import { cn }             from '@/lib/utils'

const __DISCORD_URL = 'https://redirect.luaegis.net/discord'

interface toc_entry {
  id    : string
  title : string
  level : 2 | 3
}

const __ARTICLE_ID = 'docs-article'

export function DocsTocRail() {

  const pathname               = usePathname()
  const [entries, set_entries] = useState<toc_entry[]>([])
  const [active,  set_active]  = useState<string | null>(null)

  // - scan the article for headings on every route change. wrap in rAF so the MDX content has had a - \\
  // - chance to render before we query.                                                              - \\
  useEffect(() => {

    const collect = () => {
      const article = document.getElementById(__ARTICLE_ID)
      if (!article) { set_entries([]); return }
      const nodes = Array.from(article.querySelectorAll<HTMLHeadingElement>('h2[id], h3[id]'))
      set_entries(nodes.map((n) => ({
        id   : n.id,
        title: (n.textContent ?? '').replace(/^#\s*/, '').trim(),
        level: n.tagName === 'H2' ? 2 : 3,
      })))
    }

    // - first pass next frame, then a second pass after a short delay in case Shiki or other client - \\
    // - components hydrate late and inject more headings.                                            - \\
    const raf = requestAnimationFrame(collect)
    const t   = window.setTimeout(collect, 200)
    return () => { cancelAnimationFrame(raf); window.clearTimeout(t) }
  }, [pathname])

  // - watch each tracked heading via one shared IntersectionObserver. activate the topmost heading - \\
  // - currently inside the "interest zone" (top 80px → 30% from top).                                 - \\
  useEffect(() => {

    if (entries.length === 0) { set_active(null); return }

    const article = document.getElementById(__ARTICLE_ID)
    if (!article) return

    const targets = entries
      .map((e) => article.querySelector<HTMLElement>(`#${CSS.escape(e.id)}`))
      .filter((n): n is HTMLElement => Boolean(n))

    if (targets.length === 0) return

    const visible = new Set<string>()
    const observer = new IntersectionObserver(
      (records) => {
        for (const r of records) {
          if (r.isIntersecting) visible.add(r.target.id)
          else                  visible.delete(r.target.id)
        }
        // - pick the entry that appears earliest in `entries` ordering and is currently visible. - \\
        if (visible.size > 0) {
          const first = entries.find((e) => visible.has(e.id))
          if (first) set_active(first.id)
        }
      },
      { rootMargin: '-80px 0px -70% 0px', threshold: 0 },
    )

    targets.forEach((t) => observer.observe(t))
    return () => observer.disconnect()
  }, [entries])

  // - sync active from hash on initial mount or external navigation. - \\
  useEffect(() => {
    const apply_hash = () => {
      const hash = window.location.hash.replace(/^#/, '')
      if (hash) set_active(hash)
    }
    apply_hash()
    window.addEventListener('hashchange', apply_hash)
    return () => window.removeEventListener('hashchange', apply_hash)
  }, [])

  // - show the TOC list as soon as the page has at least one h2/h3. single-entry TOC still earns its - \\
  // - keep on short pages — the active highlight tells the reader where they are.                    - \\
  const show_toc = entries.length >= 1

  return (
    <aside className="hidden md:flex flex-col w-52 shrink-0 sticky top-14 max-h-[calc(100vh-3.5rem)] py-8 pl-2 self-start overflow-y-auto">

      {show_toc && (
        <>
          <p className="pb-3 text-[12px] font-semibold text-foreground">
            On this page
          </p>
          <ul className="flex flex-col border-l border-separator">
            {entries.map((e) => {
              const is_active = active === e.id
              return (
                <li key={e.id}>
                  <a
                    href     ={`#${e.id}`}
                    className={cn(
                      'block -ml-px border-l py-1.5 text-[12.5px] leading-snug transition-colors',
                      e.level === 3 ? 'pl-6' : 'pl-3',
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
        </>
      )}

      <TocActions show_divider={show_toc} pathname={pathname ?? ''} />
    </aside>
  )
}

// ━━━ ACTIONS ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

/**
 * @description below-TOC action list. mirrors the Vercel docs right-rail footer: "Copy as Markdown",
 *              "View raw .mdx", and "Give feedback" (Discord).
 * @param show_divider whether to render a top divider — true when a TOC is rendered above.
 * @param pathname     the current docs pathname; used to build the /docs/raw/<slug> URL.
 * @returns            JSX element
 */
function TocActions({ show_divider, pathname }: { show_divider: boolean; pathname: string }) {

  const [copied, set_copied] = useState(false)

  // - turn /docs           → /docs/raw                                                             - \\
  // - turn /docs/get-started → /docs/raw/get-started                                                 - \\
  const raw_url = pathname === '/docs'
    ? '/docs/raw'
    : `/docs/raw${pathname.replace(/^\/docs/, '')}`

  const copy_markdown = async () => {
    try {
      const res  = await fetch(raw_url)
      if (!res.ok) return
      const text = await res.text()
      await navigator.clipboard.writeText(text)
      set_copied(true)
      window.setTimeout(() => set_copied(false), 1600)
    } catch {
      // - clipboard or fetch failures swallowed silently; no toast infra in docs shell yet. - \\
    }
  }

  return (
    <div className={cn('flex flex-col gap-0.5', show_divider && 'mt-6 pt-5 border-t border-separator')}>
      <button
        type     ="button"
        onClick  ={copy_markdown}
        className="group inline-flex items-center gap-2.5 rounded-md px-2 py-2 text-[12.5px] text-muted hover:bg-default/50 hover:text-foreground transition-colors"
      >
        {copied
          ? <CheckCircle  size={14} color="var(--success)" weight="Bold" />
          : <Copy         size={14} color="currentColor"   weight="Linear" />
        }
        <span>{copied ? 'Copied!' : 'Copy as Markdown'}</span>
      </button>

      <a
        href      ={raw_url}
        target    ="_blank"
        rel       ="noopener noreferrer"
        className ="group inline-flex items-center gap-2.5 rounded-md px-2 py-2 text-[12.5px] text-muted hover:bg-default/50 hover:text-foreground transition-colors no-underline"
      >
        <CodeFile size={14} color="currentColor" weight="Linear" />
        <span>View raw .mdx</span>
      </a>

      <a
        href      ={__DISCORD_URL}
        target    ="_blank"
        rel       ="noopener noreferrer"
        className ="group inline-flex items-center gap-2.5 rounded-md px-2 py-2 text-[12.5px] text-muted hover:bg-default/50 hover:text-foreground transition-colors no-underline"
      >
        <ChatRoundLine size={14} color="currentColor" weight="Linear" />
        <span>Give feedback</span>
      </a>
    </div>
  )
}
