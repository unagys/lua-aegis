'use client'

// - lua-aegis sidebar nav — route-aware, uses Next.js pathname - \\
import Link                           from 'next/link'
import { usePathname }                from 'next/navigation'
import { HamburgerMenu }              from '@solar-icons/react'
import { cn }                         from '@/lib/utils'
import { __nav_items }                from '@/lib/nav_items'
import { useManageGuildLink }         from '@/lib/use_manage_guild_link'
import { useProjectSubNav }           from '@/lib/use_project_sub_nav'

import { Button }                     from '@hui-component/button'
import { Drawer, useOverlayState }    from '@hui-component/drawer'

// - inline SVG: a corner-then-arrow connector (`└→`) — signals "child of the item above". small,    - \\
// - currentColor so it inherits the active/dimmed tone of its row.                                   - \\
function SubItemConnector({ className }: { className?: string }) {
  return (
    <svg
      width      ="14"
      height     ="14"
      viewBox    ="0 0 14 14"
      fill       ="none"
      stroke     ="currentColor"
      strokeWidth="1.4"
      strokeLinecap ="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className ={className}
    >
      <path d="M3 2v5.5a2 2 0 0 0 2 2h6.5" />
      <path d="m9 7 3 2.5-3 2.5" />
    </svg>
  )
}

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
  const pathname     = usePathname()
  const items        = __nav_items
  const manage_guild = useManageGuildLink()    // - { guild_id, guild_name, href } when on a guild manage page - \\
  const project_nav  = useProjectSubNav()      // - { uuid, name, active_tab, tabs } when on a project page    - \\

  // - hide sidebar on the project list page only — the editor at /project/[uuid] now uses the - \\
  // - dashboard sidebar with the section tabs surfaced as sub-items under "Scripts".            - \\
  if (pathname === '/project') return null

  return (
    <aside className="hidden sm:flex flex-col w-52 shrink-0 sticky top-24 gap-0.5">
      {items.map((item, idx) => {
        // - Discord Bot parent steps aside when a manage sub-page is open — the sub-item owns "active". - \\
        // - Scripts parent does the same for /project/[uuid] (its sub-items are the project sections).   - \\
        const is_manage_parent  = item.href === '/integrations/discord' && manage_guild !== null
        const is_project_parent = item.href === '/scripts' && project_nav !== null
        const is_active         = (is_manage_parent || is_project_parent)
          ? false
          : (item.exact ? pathname === item.href : pathname.startsWith(item.href))
        const show_manage_sub   = is_manage_parent
        const show_project_sub  = is_project_parent
        const sub_active        = manage_guild !== null && pathname === manage_guild.href
        return (
          <div key={item.href}>
            {item.section_title && (
              <div className={cn('px-3 pb-1', idx > 0 ? 'pt-5' : 'pt-0')}>
                <span className="text-[10px] font-medium text-white/40 tracking-wide">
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
            {show_manage_sub && manage_guild && (
              <Link
                href     ={manage_guild.href}
                className={cn(
                  'mt-0.5 flex items-center gap-2 pl-5 pr-3 py-1.5 rounded-lg text-[12.5px] font-normal transition-colors',
                  sub_active
                    ? 'text-white/85'
                    : 'text-white/45 hover:text-white/75',
                )}
              >
                <SubItemConnector className={cn('shrink-0', sub_active ? 'opacity-80' : 'opacity-60')} />
                <span className="truncate">Manage {manage_guild.guild_name ?? '…'}</span>
              </Link>
            )}
            {show_project_sub && project_nav && (
              <div className="mt-0.5 space-y-px">
                {project_nav.tabs.map(tab => {
                  const tab_active = tab.id === project_nav.active_tab
                  return (
                    <Link
                      key      ={tab.id}
                      href     ={tab.href}
                      className={cn(
                        'flex items-center gap-2 pl-5 pr-3 py-1.5 rounded-lg text-[12.5px] font-normal transition-colors',
                        tab_active
                          ? 'text-white/85'
                          : 'text-white/45 hover:text-white/75',
                      )}
                    >
                      <SubItemConnector className={cn('shrink-0', tab_active ? 'opacity-80' : 'opacity-60')} />
                      <span className="truncate">{tab.label}</span>
                    </Link>
                  )
                })}
              </div>
            )}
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
                            'px-3 pb-1 text-[11px] font-medium text-white/40 tracking-wide',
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

