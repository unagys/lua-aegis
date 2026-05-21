'use client'

// - lua-aegis sidebar nav — route-aware, uses Next.js pathname - \\
import Link                           from 'next/link'
import { usePathname }                from 'next/navigation'
import { HamburgerMenu }              from '@solar-icons/react'
import { cn }                         from '@/lib/utils'
import { __nav_items }                from '@/lib/nav_items'

import { Button }                     from '@hui-component/button'
import { Drawer, useOverlayState }    from '@hui-component/drawer'

// - TYPES - \\

export interface nav_item {
  href          : string
  label         : string
  icon          : (active: boolean) => React.ReactNode
  section_title?: string
  exact        ?: boolean
}

/**
 * @description sticky desktop sidebar — hidden on mobile, uses href routing
 * @returns {JSX.Element}
 */
export function Sidebar() {
  const pathname = usePathname()
  const items    = __nav_items

  // - hide sidebar on all project pages (create + edit) - \\
  if (pathname === '/project' || pathname.startsWith('/project/')) return null

  return (
    <aside className="hidden sm:flex flex-col w-52 shrink-0 sticky top-24 gap-0.5">
      {items.map((item, idx) => {
        const is_active = item.exact
          ? pathname === item.href
          : pathname.startsWith(item.href)
        return (
          <div key={item.href}>
            {item.section_title && (
              <div className={cn('px-3 pb-1', idx > 0 ? 'pt-5' : 'pt-0')}>
                <span className="text-[10px] font-medium text-foreground/20 tracking-wide">
                  {item.section_title}
                </span>
              </div>
            )}
            <Link href={item.href} className="block">
              <Button
                variant={is_active ? 'secondary' : 'ghost'}
                size="sm"
                className={cn(
                  'w-full justify-start font-normal',
                  is_active ? 'text-white' : 'text-white/50',
                )}
              >
                {item.icon(is_active)}
                <span>{item.label}</span>
                {is_active && <span className="ml-auto w-1.5 h-1.5 rounded-full bg-success shrink-0" />}
              </Button>
            </Link>
          </div>
        )
      })}
    </aside>
  )
}

// - MOBILE TRIGGER - \\

/**
 * @description mobile bottom sheet nav trigger — shown in navbar on small screens
 * @param {{ items: nav_item[] }} props
 * @returns {JSX.Element}
 */
export function MobileTrigger({ items }: { items: nav_item[] }) {
  const pathname   = usePathname()
  const nav_state  = useOverlayState()

  // - hide mobile nav trigger on edit project pages - \\
  if (pathname.startsWith('/project/')) return null

  return (
    <div className="sm:hidden">
      <Button
        isIconOnly
        variant="ghost"
        size="sm"
        onPress={nav_state.open}
        aria-label="Toggle navigation"
      >
        <HamburgerMenu size={16} color="currentColor" />
      </Button>

      <Drawer state={nav_state}>
        <Drawer.Backdrop>
          <Drawer.Content placement="bottom">
            <Drawer.Dialog>
              <Drawer.CloseTrigger aria-label="Close" />
              <Drawer.Handle />
              <Drawer.Header>
                <Drawer.Heading>Navigation</Drawer.Heading>
              </Drawer.Header>
              <Drawer.Body>
                <div className="flex flex-col gap-0.5 pb-2">
                  {items.map((item, idx) => {
                    const is_active = item.exact
                      ? pathname === item.href
                      : pathname.startsWith(item.href)
                    return (
                      <div key={item.href}>
                        {item.section_title && (
                          <p className={cn(
                            'px-3 pb-1 text-[11px] font-medium text-foreground/20 tracking-wide uppercase',
                            idx > 0 ? 'pt-4' : 'pt-2',
                          )}>
                            {item.section_title}
                          </p>
                        )}
                        <Link
                          href={item.href}
                          onClick={nav_state.close}
                          className={cn(
                            'flex items-center gap-3 w-full px-3 py-2.5 rounded-xl text-[14px] font-normal transition-colors',
                            is_active
                              ? 'bg-white/[0.07] text-white'
                              : 'text-white/50 hover:bg-white/[0.04] hover:text-white/70',
                          )}
                        >
                          {item.icon(is_active)}
                          {item.label}
                          {is_active && (
                            <span className="ml-auto w-1.5 h-1.5 rounded-full bg-success shrink-0" />
                          )}
                        </Link>
                      </div>
                    )
                  })}
                </div>
              </Drawer.Body>
            </Drawer.Dialog>
          </Drawer.Content>
        </Drawer.Backdrop>
      </Drawer>
    </div>
  )
}

