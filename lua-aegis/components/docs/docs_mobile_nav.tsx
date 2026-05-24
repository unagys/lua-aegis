'use client'

// - mobile-only docs nav drawer. fullscreen takeover that sits beneath the navbar + section bar     - \\
// - (top 108px = 60px navbar + 48px section bar). renders each nav group as an expandable row with  - \\
// - a chevron — tap to collapse/expand the children. matches the Vercel mobile-docs pattern; not a  - \\
// - sidebar copy. close by tapping the section bar's hamburger again or by navigating.              - \\
import { useEffect,
         useState }       from 'react'
import Link               from 'next/link'
import { usePathname }    from 'next/navigation'
import { cn }             from '@/lib/utils'
import { __docs_nav }     from '@/lib/docs_nav'
import { IconChevronRight,
         IconChevronDown } from './docs_icons'

interface props {
  open    : boolean
  on_close: () => void
}

export function DocsMobileNav({ open, on_close }: props) {

  const pathname                   = usePathname() ?? ''
  // - per-group collapsed state. default = expanded (so the user sees the items without an extra   - \\
  // - tap on first open). track only the *collapsed* ones to avoid initialising state for every    - \\
  // - group at mount.                                                                                - \\
  const [collapsed, set_collapsed] = useState<Record<string, boolean>>({})

  const toggle = (title: string) => {
    set_collapsed((s) => ({ ...s, [title]: !s[title] }))
  }

  // - lock body scroll while the drawer is open so the page underneath doesn't peek through on iOS. - \\
  useEffect(() => {
    if (!open) return
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => { document.body.style.overflow = prev }
  }, [open])

  if (!open) return null

  const is_active_item = (href: string, exact?: boolean): boolean => {
    if (exact) return pathname === href
    return pathname === href || pathname.startsWith(`${href}/`)
  }

  return (
    <div
      role        ="dialog"
      aria-modal  ="true"
      aria-label  ="Documentation navigation"
      className   ="fixed inset-x-0 bottom-0 top-[108px] z-30 overflow-y-auto bg-background md:hidden"
    >
      <nav className="px-4 py-4">
        {__docs_nav.map((group) => {

          const is_collapsed = collapsed[group.title] === true

          return (
            <div key={group.title} className="border-b border-separator last:border-b-0">

              <button
                type        ="button"
                onClick     ={() => toggle(group.title)}
                aria-expanded={!is_collapsed}
                className   ="flex w-full items-center justify-between gap-3 py-4 text-left text-[15px] font-medium text-foreground"
              >
                <span>{group.title}</span>
                <span className="shrink-0 text-foreground/50">
                  {is_collapsed
                    ? <IconChevronRight size={14} />
                    : <IconChevronDown  size={14} />
                  }
                </span>
              </button>

              {!is_collapsed && (
                <ul className="ml-3 mb-3 border-l border-separator">
                  {group.items.map((item) => {

                    const active = is_active_item(item.href, item.exact)

                    return (
                      <li key={item.href}>
                        <Link
                          href     ={item.href}
                          onClick  ={on_close}
                          className={cn(
                            'block py-2.5 pl-4 pr-2 text-[14px] leading-snug transition-colors',
                            active
                              ? 'text-foreground font-medium'
                              : 'text-foreground/55 hover:text-foreground',
                          )}
                        >
                          {item.label}
                        </Link>
                      </li>
                    )
                  })}
                </ul>
              )}
            </div>
          )
        })}
      </nav>
    </div>
  )
}
