'use client'

// - mobile-only secondary bar that sits directly below the main navbar. shows: drawer toggle + the - \\
// - current page title + an actions popover (Copy as Markdown / View raw / Give feedback). matches  - \\
// - the Vercel mobile docs layout. hidden at xl+ where the sidebar + right-rail are already visible. - \\
import { useEffect,
         useRef,
         useState }       from 'react'
import { usePathname }    from 'next/navigation'
import { createPortal }   from 'react-dom'
import { __docs_nav }     from '@/lib/docs_nav'
import { cn }             from '@/lib/utils'
import { IconMenu,
         IconX,
         IconFileText,
         IconCopy,
         IconCode,
         IconChat,
         IconCheck }      from './docs_icons'

const __DISCORD_URL = 'https://redirect.luaegis.net/discord'

// - resolve the current pathname to the closest matching docs_nav item label. falls back to a       - \\
// - title-cased version of the last path segment when no match (so /docs/foo-bar → "Foo Bar").      - \\
function __current_label(pathname: string): string {

  for (const group of __docs_nav) {
    for (const item of group.items) {
      const [path] = item.href.split('#')
      if (path === pathname) return item.label
    }
  }

  const tail = pathname.split('/').filter(Boolean).pop() ?? 'docs'
  return tail.split('-').map(s => s.charAt(0).toUpperCase() + s.slice(1)).join(' ')
}

interface props {
  /** - whether the mobile nav drawer is currently open (so the hamburger can swap to an X). - */
  is_nav_open      : boolean
  on_toggle_nav    : () => void
}

export function DocsSectionBar({ is_nav_open, on_toggle_nav }: props) {

  const pathname               = usePathname() ?? ''
  const label                  = __current_label(pathname)

  return (
    <div className="md:hidden sticky top-[60px] z-20 border-b border-separator bg-background/85 backdrop-blur">
      <div className="mx-auto flex h-12 max-w-[1216px] items-center gap-3 px-4 sm:px-6 lg:px-8">

        <button
          type        ="button"
          onClick     ={on_toggle_nav}
          aria-label  ={is_nav_open ? 'Close navigation' : 'Open navigation'}
          aria-expanded={is_nav_open}
          className   ="inline-flex h-8 w-8 items-center justify-center rounded-md text-foreground/75 hover:bg-default hover:text-foreground transition-colors"
        >
          {is_nav_open
            ? <IconX    size={16} />
            : <IconMenu size={16} />
          }
        </button>

        <p className="flex-1 truncate text-[14px] font-medium text-foreground">
          {label}
        </p>

        <SectionActions pathname={pathname} />
      </div>
    </div>
  )
}

// ━━━ ACTIONS POPOVER ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

/**
 * @description Trigger button + portal popover that surfaces the same three actions the desktop
 *              right-rail has (Copy as Markdown / View raw .mdx / Give feedback). Click-outside +
 *              Escape closes.
 * @param pathname current docs pathname; used to build the /docs/raw/<slug> URL.
 * @returns        JSX element
 */
function SectionActions({ pathname }: { pathname: string }) {

  const [open,    set_open]    = useState(false)
  const [copied,  set_copied]  = useState(false)
  const [mounted, set_mounted] = useState(false)
  const trigger_ref            = useRef<HTMLButtonElement | null>(null)
  const panel_ref              = useRef<HTMLDivElement | null>(null)

  useEffect(() => { set_mounted(true) }, [])

  // - click-outside + Escape close. - \\
  useEffect(() => {
    if (!open) return
    const on_doc_click = (e: MouseEvent) => {
      const t = e.target as Node
      if (panel_ref.current?.contains(t)) return
      if (trigger_ref.current?.contains(t)) return
      set_open(false)
    }
    const on_key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') set_open(false)
    }
    document.addEventListener('mousedown', on_doc_click)
    document.addEventListener('keydown', on_key)
    return () => {
      document.removeEventListener('mousedown', on_doc_click)
      document.removeEventListener('keydown', on_key)
    }
  }, [open])

  const raw_url = pathname === '/docs'
    ? '/docs/raw'
    : `/docs/raw${pathname.replace(/^\/docs/, '')}`

  const copy_markdown = async () => {
    try {
      const res = await fetch(raw_url)
      if (!res.ok) return
      const text = await res.text()
      await navigator.clipboard.writeText(text)
      set_copied(true)
      window.setTimeout(() => {
        set_copied(false)
        set_open(false)
      }, 1200)
    } catch {
      // silent — no toast infra yet
    }
  }

  return (
    <>
      <button
        ref       ={trigger_ref}
        type      ="button"
        onClick   ={() => set_open((v) => !v)}
        aria-label="Page actions"
        aria-expanded={open}
        className ={cn(
          'inline-flex h-8 w-8 items-center justify-center rounded-md transition-colors',
          open
            ? 'bg-default text-foreground'
            : 'text-foreground/70 hover:bg-default hover:text-foreground',
        )}
      >
        <IconFileText size={16} />
      </button>

      {/* - portal the panel so it escapes the navbar's backdrop-blur containing block. - */}
      {open && mounted && createPortal(
        <>
          {/* dim overlay, click closes */}
          <div
            className ="fixed inset-0 z-40 bg-background/40"
            aria-hidden="true"
            onClick   ={() => set_open(false)}
          />

          <div
            ref       ={panel_ref}
            role      ="menu"
            aria-label="Page actions"
            className ="fixed top-[120px] right-4 z-50 w-60 overflow-hidden rounded-lg border border-separator bg-surface shadow-xl"
          >
            <div className="flex items-center justify-between px-3 py-2 border-b border-separator">
              <p className="text-[11.5px] font-medium text-foreground/55">
                Page actions
              </p>
              <button
                type     ="button"
                onClick  ={() => set_open(false)}
                aria-label="Close"
                className="inline-flex h-6 w-6 items-center justify-center rounded text-foreground/55 hover:text-foreground"
              >
                <IconX size={14} />
              </button>
            </div>

            <div className="flex flex-col p-1">
              <button
                type     ="button"
                onClick  ={copy_markdown}
                className="inline-flex items-center gap-2.5 rounded-md px-2.5 py-2 text-left text-[13.5px] text-foreground/80 hover:bg-default/60 hover:text-foreground transition-colors"
              >
                {copied
                  ? <IconCheck size={15} className="text-success" />
                  : <IconCopy  size={15} />
                }
                <span>{copied ? 'Copied!' : 'Copy as Markdown'}</span>
              </button>

              <a
                href      ={raw_url}
                target    ="_blank"
                rel       ="noopener noreferrer"
                onClick   ={() => set_open(false)}
                className ="inline-flex items-center gap-2.5 rounded-md px-2.5 py-2 text-[13.5px] text-foreground/80 hover:bg-default/60 hover:text-foreground transition-colors no-underline"
              >
                <IconCode size={15} />
                <span>View raw .mdx</span>
              </a>

              <a
                href      ={__DISCORD_URL}
                target    ="_blank"
                rel       ="noopener noreferrer"
                onClick   ={() => set_open(false)}
                className ="inline-flex items-center gap-2.5 rounded-md px-2.5 py-2 text-[13.5px] text-foreground/80 hover:bg-default/60 hover:text-foreground transition-colors no-underline"
              >
                <IconChat size={15} />
                <span>Give feedback</span>
              </a>
            </div>
          </div>
        </>,
        document.body,
      )}
    </>
  )
}
