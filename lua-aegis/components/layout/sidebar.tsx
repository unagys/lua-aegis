'use client'

// - lua-aegis dashboard sidebar — desktop. parented-nav logic lives in useResolvedNav (lib/use_resolved_nav) - \\
// - so adding a new parented item is a single registry edit there, no row code to change here.                - \\
import Link                           from 'next/link'
import { usePathname }                from 'next/navigation'
import { Suspense }                   from 'react'
import { HamburgerMenu, Camera }      from '@solar-icons/react'
import { cn }                         from '@/lib/utils'
import { __nav_items,
         type nav_item }              from '@/lib/nav_items'
import { __OPERATOR_DISCORD_ID }      from '@/lib/constants'
import { useResolvedNav,
         type resolved_sub_item }     from '@/lib/use_resolved_nav'
import { useSession,
         get_plan }                   from '@/components/layout/layout_components'
import type { session_user }          from '@/components/layout/layout_components'
import { useAvatarEditor }            from '@/components/avatar/avatar_editor'
import { on_glow_move,
         CursorGlowLayers }           from '@/components/layout/cursor_glow'

import { Button }                     from '@hui-component/button'
import { Chip }                       from '@hui-component/chip'
import { Skeleton }                   from '@hui-component/skeleton'
import { Drawer, useOverlayState }    from '@hui-component/drawer'

// !!! TYPE RE-EXPORT !!! \\

// - re-export so existing imports of `nav_item` from sidebar keep working. canonical home is nav_items.tsx. - \\
export type { nav_item }

// !!! SHARED PRIMITIVES !!! \\

/**
 * @description corner-then-arrow connector (`└→`) — signals "child of the item above". currentColor
 *   so it inherits the active/dimmed tone of its row.
 */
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

/**
 * @description single sub-item row rendered beneath a parented nav button. consumes the normalized
 *   shape from useResolvedNav so callers don't reach into project / settings / manage_guild types.
 */
function SubLink({ item }: { item: resolved_sub_item }) {
  return (
    <Link
      href     ={item.href}
      className={cn(
        'sidebar-sub-row flex items-center gap-2 pl-5 pr-3 py-1.5 rounded-lg text-[12.5px] font-normal transition-colors',
        item.active
          ? 'text-foreground/85'
          : 'text-foreground/45 hover:text-foreground/75',
      )}
    >
      <SubItemConnector className={cn('shrink-0', item.active ? 'opacity-80' : 'opacity-60')} />
      <span className="truncate">{item.label}</span>
    </Link>
  )
}

/**
 * @description profile widget at the top of the sidebar. avatar + name + plan chip, link to settings.
 *   single source of identity across all (dashboard) routes.
 */
function ProfileHero({ user }: { user: session_user | null }) {

  // - the dashboard layout is auth-gated by middleware, so reaching here with user === null means - \\
  // - the session JWT cookie is still hydrating (TopbarProvider populates it on mount). render     - \\
  // - skeletons in the same dimensions as the real hero so the row doesn't shift on populate.     - \\
  if (!user) {
    return (
      <div className="flex items-center gap-4 pb-5 mb-1" aria-label="Loading account">
        <Skeleton className="w-16 h-16 rounded-2xl shrink-0" />
        <div className="min-w-0 flex-1 space-y-2">
          <Skeleton className="w-28 h-5 rounded-md" />
          <Skeleton className="w-12 h-5 rounded-full" />
        </div>
      </div>
    )
  }

  // - pre-resolved by /auth/me: custom upload → discord avatar → default template. - \\
  const avatar_url                = user.avatar_url ?? null
  const { open: open_avatar_edit } = useAvatarEditor()

  return (
    <div className="flex items-center gap-4 pb-5 mb-1">

      {/* - avatar opens the editor; the rest of the hero still links to settings. - */}
      <button
        type      ="button"
        onClick   ={open_avatar_edit}
        aria-label="Edit avatar"
        className ="relative w-16 h-16 shrink-0 rounded-2xl group/avatar"
      >
        {avatar_url && (
          <img
            src       ={avatar_url}
            alt       =""
            aria-hidden
            className ="absolute inset-0 w-full h-full rounded-2xl object-cover scale-125 opacity-35 blur-[10px]"
          />
        )}
        <div className="relative w-16 h-16 rounded-2xl overflow-hidden bg-foreground/[0.06] flex items-center justify-center transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] group-hover/avatar:scale-[1.04]">
          {avatar_url ? (
            <img
              src      ={avatar_url}
              alt      ={user.username}
              width    ={64}
              height   ={64}
              className="w-full h-full object-cover"
            />
          ) : (
            <span className="text-xl text-foreground/35 font-medium">
              {user.username[0]?.toUpperCase() ?? '?'}
            </span>
          )}
          {/* - hover scrim + camera affordance signals the avatar is editable. - */}
          <div className="absolute inset-0 flex items-center justify-center bg-black/45 opacity-0 group-hover/avatar:opacity-100 transition-opacity duration-200">
            <Camera size={18} color="white" weight="Bold" />
          </div>
        </div>
      </button>

      <Link href="/settings/profile" className="min-w-0 group" aria-label="Settings">
        <p className="text-[20px] font-medium text-foreground/90 truncate group-hover:text-foreground transition-colors" style={{ letterSpacing: '-0.25px' }}>
          {user.username}
        </p>
        <div className="flex items-center gap-2 mt-1.5">
          {user.handle && user.handle !== user.username && (
            <span className="text-[13px] text-foreground/40 truncate min-w-0">{user.handle}</span>
          )}
          <Chip variant="soft" size="sm" className="shrink-0">{get_plan(user)}</Chip>
        </div>
      </Link>
    </div>
  )
}

// !!! SIDEBAR !!! \\

/**
 * @description pure presentational sidebar — profile hero + parented nav rows. takes the resolved
 *   nav data through props (no hooks) so it can be rendered by the real dashboard sidebar (live
 *   session + route, via SidebarInner) AND the marketing hero preview (mock user + static active
 *   state). add new parented items in lib/use_resolved_nav.ts; active / sub-item resolution stays
 *   caller-supplied here.
 * @param {{ user, items, isActive, subItemsFor }} props
 * @returns {JSX.Element}
 */
export function SidebarView({
  user,
  items,
  isActive,
  subItemsFor,
  force_visible = false,
}: {
  user         : session_user | null
  items        : nav_item[]
  isActive     : (item: nav_item) => boolean
  subItemsFor  : (parent_href: string) => resolved_sub_item[] | null
  // - preview-only: keep the sidebar shown below the sm breakpoint (the hero renders a desktop-width - \\
  // -  layout scaled down). default off = real sidebar stays hidden on mobile (drawer takes over).    - \\
  force_visible?: boolean
}) {

  return (
    <aside className={cn('flex-col w-52 shrink-0 sticky top-24 gap-0.5', force_visible ? 'flex' : 'hidden sm:flex')}>

      <ProfileHero user={user} />

      {items.map((item, idx) => {
        const active = isActive(item)
        const subs   = subItemsFor(item.href)
        return (
          <div key={item.href}>
            {item.section_title && (
              <div className={cn('px-3 pb-1', idx > 0 ? 'pt-5' : 'pt-0')}>
                <span className="text-[12px] font-medium text-foreground/40 tracking-wide">
                  {item.section_title}
                </span>
              </div>
            )}
            <Link
              href        ={item.href}
              onMouseMove ={on_glow_move}
              className   ="group relative block rounded-3xl"
            >
              <Button
                variant={active ? 'secondary' : 'ghost'}
                size="sm"
                className={cn(
                  'w-full justify-start font-normal transition-colors duration-200',
                  active ? 'text-foreground' : 'text-foreground/50',
                )}
              >
                {item.icon(active)}
                <span>{item.label}</span>
                <span
                  className={cn(
                    'ml-auto w-1.5 h-1.5 rounded-full bg-success shrink-0 transition-[transform,opacity] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)]',
                    active ? 'scale-100 opacity-100' : 'scale-50 opacity-0',
                  )}
                />
              </Button>
              {/* cursor-following glow — border ring + soft spotlight, fades in on hover */}
              <CursorGlowLayers radius="rounded-3xl" />
            </Link>
            {subs && (
              <div className="mt-0.5 space-y-px">
                {subs.map(sub => <SubLink key={sub.id} item={sub} />)}
              </div>
            )}
          </div>
        )
      })}

    </aside>
  )

}

/**
 * @description sticky desktop sidebar — wires live session + route nav into the presentational
 *   <SidebarView/>. all "is this a parent?" logic comes from useResolvedNav, so this just walks
 *   __nav_items and asks the hook for active state + sub-items, then hides operator-only rows from
 *   everyone but the operator discord_id.
 *
 *   exported `Sidebar` below wraps this in a Suspense boundary because useResolvedNav transitively
 *   calls useSearchParams (via useProjectSubNav's `?tab=` read), and Next 16 bails prerender on any
 *   page that mounts a useSearchParams caller without one.
 *
 * @returns {JSX.Element}
 */
function SidebarInner() {

  const nav      = useResolvedNav()
  const { user } = useSession()
  // - hide operator-only items (e.g. exec-logs) from everyone but the operator discord_id. - \\
  const __items  = __nav_items.filter(i => !i.operator_only || user?.discord_id === __OPERATOR_DISCORD_ID)

  return (
    <SidebarView
      user        ={user}
      items       ={__items}
      isActive    ={(item) => nav.is_active(item)}
      subItemsFor ={(href) => nav.sub_items(href)}
    />
  )

}

/**
 * @description placeholder that holds the sidebar's dimensions while SidebarInner suspends during
 *   page navigation (triggered by useSearchParams in useProjectSubNav). same width + sticky so the
 *   main content column doesn't shift when transitioning between pages.
 */
function SidebarFallback() {
  return (
    <aside className="hidden sm:flex flex-col w-52 shrink-0 sticky top-24 gap-0.5" aria-hidden>
      <div className="flex items-center gap-4 pb-5 mb-1">
        <Skeleton className="w-16 h-16 rounded-2xl shrink-0" />
        <div className="min-w-0 flex-1 space-y-2">
          <Skeleton className="w-28 h-5 rounded-md" />
          <Skeleton className="w-12 h-5 rounded-full" />
        </div>
      </div>
      {[80, 72, 64, 72, 80].map((w, i) => (
        <Skeleton key={i} className="h-8 rounded-lg" style={{ width: `${w}%` }} />
      ))}
    </aside>
  )
}

/**
 * @description public wrapper — adds the Suspense boundary required by Next 16 around any tree that
 *   transitively calls useSearchParams (we do, via useResolvedNav → useProjectSubNav). fallback renders
 *   a skeleton that holds the sidebar's space so the layout doesn't shift on page navigation.
 * @returns {JSX.Element}
 */
export function Sidebar() {
  return (
    <Suspense fallback={<SidebarFallback />}>
      <SidebarInner />
    </Suspense>
  )
}

// !!! MOBILE TRIGGER (legacy non-dashboard bottom-sheet) !!! \\

/**
 * @description mobile bottom-sheet nav trigger used by the legacy Navbar (non-dashboard routes). the
 *   dashboard's mobile drawer is at components/layout/dashboard_mobile_drawer and uses useResolvedNav
 *   directly — this trigger stays flat (no parented sub-items) because it sits on routes outside the
 *   dashboard shell where the sub-nav hooks would all return null anyway.
 * @param   {{ items: nav_item[] }} props
 * @returns {JSX.Element | null}
 */
export function MobileTrigger({ items }: { items: nav_item[] }) {

  const pathname  = usePathname()
  const nav_state = useOverlayState()

  // - hide on edit project pages - \\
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
                            'px-3 pb-1 text-[12px] font-medium text-foreground/40 tracking-wide',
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
                              ? 'bg-foreground/[0.07] text-foreground'
                              : 'text-foreground/50 hover:bg-foreground/[0.04] hover:text-foreground/70',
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
