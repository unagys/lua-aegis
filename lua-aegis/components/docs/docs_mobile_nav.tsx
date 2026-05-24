'use client'

// - mobile-only side drawer for the sidebar nav. controlled HeroUI Drawer driven by the shell's    - \\
// - useOverlayState. closes on link tap or backdrop click.                                          - \\
import Link               from 'next/link'
import { usePathname }    from 'next/navigation'
import { Drawer,
         useOverlayState } from '@hui-component/drawer'
import { cn }             from '@/lib/utils'
import { __docs_nav,
         type docs_nav_item } from '@/lib/docs_nav'

interface props {
  open    : boolean
  on_close: () => void
}

export function DocsMobileNav({ open, on_close }: props) {

  const pathname = usePathname()

  // - convert the shell's boolean+callback into the overlay state shape HeroUI Drawer expects. - \\
  const state = useOverlayState({ isOpen: open, onOpenChange: (next) => { if (!next) on_close() } })

  const is_active = (item: docs_nav_item): boolean => {
    const [path, frag] = item.href.split('#')
    if (item.exact) return pathname === path
    if (frag) return pathname === path
    return pathname === path || pathname.startsWith(`${path}/`)
  }

  return (
    <Drawer state={state}>
      <Drawer.Backdrop>
        <Drawer.Content placement="left">
          <Drawer.Dialog className="w-[280px]">
            <Drawer.CloseTrigger aria-label="Close menu" />
            <Drawer.Header>
              <Drawer.Heading>Menu</Drawer.Heading>
            </Drawer.Header>
            <Drawer.Body className="px-4 pb-5">
              {__docs_nav.map((group, idx) => (
                <div key={group.title} className={cn('flex flex-col', idx > 0 && 'mt-5')}>
                  <p className="pb-2 text-[12px] font-semibold text-foreground">
                    {group.title}
                  </p>
                  {group.items.map(item => {
                    const active = is_active(item)
                    return (
                      <Link
                        key      ={item.href}
                        href     ={item.href}
                        onClick  ={on_close}
                        className={cn(
                          'py-1.5 text-[14px] leading-snug transition-colors',
                          active
                            ? 'text-foreground font-medium'
                            : 'text-muted hover:text-foreground',
                        )}
                      >
                        {item.label}
                      </Link>
                    )
                  })}
                </div>
              ))}
            </Drawer.Body>
          </Drawer.Dialog>
        </Drawer.Content>
      </Drawer.Backdrop>
    </Drawer>
  )
}
