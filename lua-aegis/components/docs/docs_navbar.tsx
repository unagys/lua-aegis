'use client'

// - docs top bar — Vercel-style chrome. logo + inline nav items on the left, flexible spacer, then  - \\
// - the ⌘K search pill + theme toggle + Dashboard CTA on the right. theme tokens drive color so the - \\
// - .light / .dark class on .docs-root flips everything together.                                    - \\
import Link                from 'next/link'
import { usePathname }     from 'next/navigation'
import { AltArrowDown }    from '@solar-icons/react'
import { Button }          from '@hui-component/button'
import { AegisLogo }       from '@/components/icons/aegis_logo'
import { DocsThemeToggle } from './docs_theme'
import { DocsSearch }      from './docs_search'

// - links that target the main site (Home / Pricing / Resources / Dashboard) MUST cross-host when    - \\
// - the navbar renders on docs.luaegis.net — otherwise the browser stays on docs.* and middleware    - \\
// - 404s the request (host-path mismatch). NEXT_PUBLIC_APP_URL is inlined at build time so this is   - \\
// - client-safe; empty in dev = relative link = same-host behaviour we already want there.            - \\
const __app_url = process.env.NEXT_PUBLIC_APP_URL ?? ''
const __app     = (path: string) => `${__app_url}${path}`

interface nav_item {
  label    : string
  href    ?: string
  /** - dropdown trigger when present; chevron is rendered automatically. - */
  dropdown?: boolean
  /** - mark active when the current path starts with this prefix (or matches `href`). - */
  match   ?: string
  /** - active only when the current pathname equals `match` exactly. for "/" entries. - */
  exact   ?: boolean
  /** - render as <a target="_blank"> instead of next/link; never marked active. - */
  external?: boolean
}

const __nav: nav_item[] = [
  { label: 'Home',      href: __app('/'),                                match: '/', exact: true },
  { label: 'Pricing',   href: __app('/pricing'),                         match: '/pricing'        },
  { label: 'Resources', href: __app('/resources'),                       match: '/resources'      },
  { label: 'Discord',   href: 'https://redirect.luaegis.net/discord',    external: true           },
]

// - drop the mobile-hamburger from the navbar — DocsSectionBar owns the drawer toggle at <md. - \\
// - kept as a prop for back-compat with DocsShell but currently unused inside this component.   - \\

export function DocsNavbar(_props: { onOpenMobileNav: () => void }) {

  const pathname = usePathname() ?? ''

  return (
    <header className="sticky top-0 z-30 border-b border-separator bg-background/85 backdrop-blur">
      <div className="mx-auto flex h-[60px] max-w-[1216px] items-center gap-6 px-4 sm:px-6 lg:px-8">

        {/* LOGO + brand */}
        <Link
          href     ="/docs"
          className="flex items-center gap-2 text-foreground no-underline shrink-0"
          aria-label="Lua Aegis docs home"
        >
          <AegisLogo className="h-5 w-5" />
          <span className="text-[15px] font-semibold tracking-[-0.01em]">
            Lua Aegis
          </span>
        </Link>

        {/* INLINE NAV (md+) */}
        <nav className="hidden md:flex items-center gap-1">
          {__nav.map((item) => {

            // - external items never get the active state; exact-match items only activate on the - \\
            // - precise path; everything else uses startsWith.                                     - \\
            const is_active = !item.external && !!item.match && (
              item.exact
                ? pathname === item.match
                : pathname.startsWith(item.match)
            )

            const cls = `inline-flex items-center gap-1 rounded-full px-3 h-8 text-[13.5px] transition-colors no-underline ${
              is_active
                ? 'bg-default text-foreground font-medium'
                : 'text-foreground/75 hover:text-foreground hover:bg-default/60'
            }`

            const inner = (
              <>
                {item.label}
                {item.dropdown && (
                  <AltArrowDown size={11} color="currentColor" weight="Bold" className="opacity-70" />
                )}
              </>
            )

            if (!item.href) {
              return (
                <button key={item.label} type="button" className={cls}>
                  {inner}
                </button>
              )
            }

            if (item.external) {
              return (
                <a key={item.label} href={item.href} target="_blank" rel="noopener noreferrer" className={cls}>
                  {inner}
                </a>
              )
            }

            return (
              <Link key={item.label} href={item.href} className={cls}>
                {inner}
              </Link>
            )
          })}
        </nav>

        {/* SPACER */}
        <div className="flex-1" />

        {/* RIGHT: search + theme + CTA */}
        <div className="flex items-center gap-2">
          <DocsSearch />
          <DocsThemeToggle />
          <Link href={__app('/dashboard')} className="!no-underline shrink-0">
            <Button variant="primary" size="sm">
              Dashboard
            </Button>
          </Link>
        </div>
      </div>
    </header>
  )
}
