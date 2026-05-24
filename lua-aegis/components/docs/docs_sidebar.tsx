'use client'

// - docs sidebar — Vercel-style nav grouped by section. matches pathname (and hash, for anchored  - \\
// - items that point at #fragments inside a page).                                                  - \\
import Link               from 'next/link'
import { usePathname }    from 'next/navigation'
import { useEffect,
         useState }       from 'react'
import { cn }             from '@/lib/utils'
import { __docs_nav,
         type docs_nav_item } from '@/lib/docs_nav'

export function DocsSidebar() {

  const pathname           = usePathname()
  const [hash, set_hash]   = useState<string>('')

  // - keep `hash` in sync with the URL so anchor-style sidebar items can highlight as the user navs. - \\
  // - hashchange covers manual clicks; scroll polling catches programmatic history.replaceState that - \\
  // - the right-rail TOC uses (which doesn't fire a hashchange event).                                - \\
  useEffect(() => {
    if (typeof window === 'undefined') return
    const read = () => set_hash(window.location.hash)
    read()
    window.addEventListener('hashchange', read)
    window.addEventListener('scroll', read, { passive: true })
    return () => {
      window.removeEventListener('hashchange', read)
      window.removeEventListener('scroll', read)
    }
  }, [])

  const is_active = (item: docs_nav_item): boolean => {
    const [path, frag] = item.href.split('#')
    if (item.exact) return pathname === path && !hash
    if (frag) return pathname === path && hash === `#${frag}`
    return pathname === path || pathname.startsWith(`${path}/`)
  }

  return (
    <aside className="hidden md:flex flex-col w-60 shrink-0 sticky top-14 max-h-[calc(100vh-3.5rem)] overflow-y-auto py-8 pl-4 pr-6">
      {__docs_nav.map((group, idx) => (
        <div key={group.title} className={cn('flex flex-col gap-0.5', idx > 0 && 'mt-7')}>
          <p className="pb-2 text-[12.5px] text-foreground/65">
            {group.title}
          </p>
          {group.items.map(item => {
            const active = is_active(item)
            return (
              <Link
                key      ={item.href}
                href     ={item.href}
                className={cn(
                  'block rounded-md px-2.5 py-1.5 text-[13.5px] leading-snug transition-colors',
                  active
                    ? 'bg-default text-foreground'
                    : 'text-muted hover:bg-default/50 hover:text-foreground',
                )}
              >
                {item.label}
              </Link>
            )
          })}
        </div>
      ))}
    </aside>
  )
}
