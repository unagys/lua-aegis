'use client'

// - dashboard mobile nav — left, full-height panel (whop-style push drawer). sits fixed BEHIND the - \\
// - page content (DashboardShell, z-40); when open, the content card shifts right + scales, exposing - \\
// - this panel. session is passed as props to avoid an import cycle with layout_components.           - \\
import { Fragment, Suspense }          from 'react'
import Link                          from 'next/link'
import { SettingsMinimalistic,
         Logout }                    from '@solar-icons/react'
import { AegisLogo }                 from '@/components/icons/aegis_logo'
import { __nav_items,
         __resource_items,
         type nav_item }             from '@/lib/nav_items'
import { __OPERATOR_DISCORD_ID }     from '@/lib/constants'
import { useResolvedNav,
         type resolved_sub_item }    from '@/lib/use_resolved_nav'
import { cn }                        from '@/lib/utils'
import type { session_user }         from '@/components/layout/topbar'
import { DiscordAvatarImage }        from '@/components/discord_avatar'

import { Avatar }                    from '@hui-component/avatar'
import { Popover }                   from '@hui-component/popover'
import { Chip }                      from '@hui-component/chip'
import { get_plan }                  from '@/components/layout/layout_components'
import { useWorkspace }              from '@/components/layout/workspace_provider'

// - the menu has no reveal animation of its own — it sits statically inside the panel. the only      - \\
// - motion is the page content card sliding right + scaling to expose it (driven by DashboardShell). - \\

/**
 * @description left full-height dashboard mobile push-drawer — brand header, nav list, resources, account pill
 * @param {{ user, sign_out, open, on_close }} props
 * @param {session_user | null}    props.user      - current session user (null when logged out)
 * @param {() => Promise<void>}     props.sign_out  - sign-out action from useSession
 * @param {boolean}                 props.open      - whether the drawer is revealed
 * @param {() => void}              props.on_close  - closes the shared nav state
 * @returns {JSX.Element}
 */
interface drawer_props {
  user     : session_user | null
  sign_out : () => Promise<void>
  open     : boolean
  on_close : () => void
}

/**
 * @description public wrapper — adds the Suspense boundary required by Next 16 around any tree that
 *   transitively calls useSearchParams (we do, via useResolvedNav → useProjectSubNav). fallback is
 *   `null` so the page card transition doesn't flash a placeholder during prerender → hydrate.
 */
export function DashboardMobileDrawer(props: drawer_props) {
  return (
    <Suspense fallback={null}>
      <DashboardMobileDrawerInner {...props} />
    </Suspense>
  )
}

function DashboardMobileDrawerInner({
  user,
  sign_out,
  open,
  on_close,
}: drawer_props) {

  const nav = useResolvedNav()
  const { active, workspaces, is_switching,
          permission_ready, can, switch_to } = useWorkspace()
  // - pre-resolved by /auth/me: custom upload → discord avatar → default template. - \\
  const avatar_url = user?.avatar_url ?? null

  // - single sub-item row — indented with connector, brighter text when active. consumes the     - \\
  // - normalized shape from useResolvedNav so we don't reach into per-hook types.                  - \\
  const sub_link = (sub: resolved_sub_item) => (
    <div key={sub.id}>
      <Link
        href     ={sub.href}
        onClick  ={on_close}
        className={cn(
          'flex items-center gap-2.5 w-full pl-9 pr-3 py-2 rounded-xl text-[13.5px] font-normal transition-colors',
          sub.active
            ? 'text-foreground/85'
            : 'text-foreground/45 hover:text-foreground/75',
        )}
      >
        <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={cn('shrink-0', sub.active ? 'opacity-80' : 'opacity-60')}>
          <path d="M3 2v5.5a2 2 0 0 0 2 2h6.5" />
          <path d="m9 7 3 2.5-3 2.5" />
        </svg>
        <span className="truncate">{sub.label}</span>
      </Link>
    </div>
  )

  // - shared row markup — one parent button + (optional) expanded children. parented behaviour is - \\
  // - declared once in lib/use_resolved_nav.ts; adding a new parent doesn't touch this file.       - \\
  const render_row = (item: nav_item) => {
    const active = nav.is_active(item)
    const subs   = nav.sub_items(item.href)
    return (
      <Fragment key={item.href}>
        <div>
          <Link
            href     ={item.href}
            onClick  ={on_close}
            className={cn(
              'flex items-center gap-3.5 w-full px-3 py-3 rounded-2xl text-[15px] font-normal transition-colors',
              active
                ? 'bg-foreground/[0.07] text-foreground'
                : 'text-foreground/50 hover:bg-foreground/[0.04] hover:text-foreground/70',
            )}
          >
            {item.icon(active)}
            <span>{item.label}</span>
            {active && <span className="ml-auto w-1.5 h-1.5 rounded-full bg-success shrink-0" />}
          </Link>
        </div>
        {subs && subs.map(sub_link)}
      </Fragment>
    )
  }

  return (
    // - dark scene layer BEHIND the page content (z-30 < shell z-40). holds the floating sidebar    - \\
    // - card; the page content card (DashboardShell) floats to its right with a gap, both inset from - \\
    // - the screen edges so the scene shows around + between them.                                   - \\
    <aside
      aria-hidden={!open}
      className={cn(
        'fixed inset-0 z-30 bg-background sm:hidden',
        !open && 'pointer-events-none',
      )}
    >
    {/* - sidebar PANEL — full height, flush to the top/bottom/left edges. transparent (no bg/border): - */}
    {/* - the menu sits directly on the scene; the page card to its right is what reads as elevated.    - */}
    {/* - right edge at 67% sits just left of the page panel (lands at 70%) → 3% gap. padding respects   - */}
    {/* - the notch (top) + home indicator (bottom) safe areas.                                          - */}
    <div
      className={cn(
        'absolute inset-y-0 left-0 w-[67%] flex flex-col overflow-hidden',
        'px-5 pt-[calc(env(safe-area-inset-top,0px)+1.5rem)] pb-[calc(env(safe-area-inset-bottom,0px)+1.25rem)]',
      )}
    >

      {/* - HEADER ROW — logo + brand name - */}
      <div className="shrink-0 flex items-center gap-2.5">
        <AegisLogo className="w-6 h-6 text-foreground" />
        <span className="text-[17px] font-normal text-foreground" style={{ letterSpacing: '-0.7px' }}>Lua Aegis</span>
      </div>

      {/* - BODY — scrollable nav + resources. Settings is now a regular nav row with its 5 sub-tabs - */}
      {/* - expanded inline when active (mirrors the desktop sidebar's parented layout).              - */}
      <div className="flex-1 min-h-0 overflow-y-auto scrollbar-hide mt-7 flex flex-col gap-0.5">
        {workspaces.length > 1 && (
          <div className="mb-5 rounded-2xl bg-foreground/[0.035] p-2">
            <p className="px-2 pb-1.5 text-[10px] font-medium uppercase tracking-wide text-foreground/30">Workspace</p>
            {workspaces.map(workspace => (
              <button
                key      ={workspace.owner_id}
                type     ="button"
                disabled ={is_switching}
                onClick  ={() => { on_close(); void switch_to(workspace.owner_id) }}
                className={cn(
                  'flex w-full items-center rounded-xl px-2 py-2 text-left text-[13px] transition-colors',
                  active?.owner_id === workspace.owner_id
                    ? 'bg-foreground/[0.08] text-foreground/85'
                    : 'text-foreground/45 hover:bg-foreground/[0.05] hover:text-foreground/70',
                )}
              >
                <img src={workspace.avatar_url} alt="" className="size-6 shrink-0 rounded-lg object-cover bg-foreground/[0.06] mr-2.5" />
                <span className="truncate">{workspace.owner_name}</span>
                {active?.owner_id === workspace.owner_id && <span className="ml-auto h-1.5 w-1.5 rounded-full bg-success" />}
              </button>
            ))}
          </div>
        )}
        {__nav_items.filter(item =>
          (!item.operator_only || user?.discord_id === __OPERATOR_DISCORD_ID) &&
          (!item.permission || !permission_ready || can(item.permission)),
        ).map((item, idx) => (
          <Fragment key={item.href}>
            {item.section_title && (
              <p
                className={cn(
                  'px-3 pb-1 text-[11px] font-medium text-foreground/40 tracking-wide',
                  idx > 0 ? 'pt-5' : 'pt-2',
                )}
              >
                {item.section_title}
              </p>
            )}
            {render_row(item)}
          </Fragment>
        ))}

        <p className="px-3 pb-1 pt-5 text-[11px] font-medium text-foreground/40 tracking-wide">
          Resources
        </p>
        {__resource_items.map(render_row)}
      </div>

      {/* - FOOTER — account pill opens a HeroUI popover (Settings + Sign out), or sign-in. Trigger - */}
      {/* - needs w-full: it wraps the button in a fit-content div, so the button's w-full alone     - */}
      {/* - only fills that shrunken wrapper → card hugs its content unless the trigger stretches.    - */}
      <div className="shrink-0 pt-4">
        {user ? (
          <Popover>
            <Popover.Trigger className="w-full">
              <button
                aria-label  ="Account menu"
                onMouseMove ={e => {
                  const r = e.currentTarget.getBoundingClientRect()
                  e.currentTarget.style.setProperty('--gx', `${e.clientX - r.left}px`)
                  e.currentTarget.style.setProperty('--gy', `${e.clientY - r.top}px`)
                }}
                className   ="group relative overflow-hidden flex items-center gap-3 w-full px-3 py-2.5 rounded-2xl bg-foreground/[0.04] hover:bg-foreground/[0.07] transition-colors"
              >
                {/* cursor-following glow — border ring + soft spotlight fill (fades in on hover) */}
                <span
                  aria-hidden
                  className="pointer-events-none absolute inset-0 rounded-2xl opacity-0 group-hover:opacity-100 transition-opacity duration-300"
                  style    ={{
                    padding            : '1px',
                    background          : 'radial-gradient(140px circle at var(--gx,50%) var(--gy,50%), rgb(var(--glow-rgb, 140 150 255) / 0.55), transparent 65%)',
                    WebkitMask          : 'linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0)',
                    WebkitMaskComposite : 'xor',
                    maskComposite       : 'exclude',
                  }}
                />
                <span
                  aria-hidden
                  className="pointer-events-none absolute inset-0 rounded-2xl opacity-0 group-hover:opacity-100 transition-opacity duration-300"
                  style    ={{ background: 'radial-gradient(120px circle at var(--gx,50%) var(--gy,50%), rgb(var(--glow-rgb, 140 150 255) / 0.12), transparent 70%)' }}
                />
                <Avatar size="sm" className="w-8 h-8 text-[12px] shrink-0 relative">
                  <DiscordAvatarImage src={avatar_url} discord_id={user.discord_id} alt={user.username} />
                  <Avatar.Fallback>{user.username[0]?.toUpperCase() ?? '?'}</Avatar.Fallback>
                </Avatar>
                <div className="relative min-w-0 flex flex-col items-start flex-1">
                  <span className="text-[14px] font-medium text-foreground/85 truncate leading-none">{user.username}</span>
                </div>
                <Chip variant="soft" size="sm" className="relative shrink-0">{get_plan(user)}</Chip>
              </button>
            </Popover.Trigger>
            <Popover.Content placement="top" aria-label="Account menu">
              <div className="p-1 min-w-[12rem]">
                <Link
                  href     ="/settings"
                  onClick  ={on_close}
                  className="flex items-center gap-2.5 w-full px-3 py-2.5 rounded-2xl text-[14px] text-foreground/70 hover:bg-foreground/[0.05] hover:text-foreground transition-colors"
                >
                  <SettingsMinimalistic size={16} color="currentColor" />
                  Settings
                </Link>
                <button
                  onClick  ={sign_out}
                  className="flex items-center gap-2.5 w-full px-3 py-2.5 rounded-2xl text-[14px] text-danger hover:bg-foreground/[0.05] transition-colors"
                >
                  <Logout size={16} color="currentColor" />
                  Sign out
                </button>
              </div>
            </Popover.Content>
          </Popover>
        ) : (
          <Link
            href     ="/login"
            onClick  ={on_close}
            className="flex items-center justify-center w-full px-4 py-3 rounded-full text-[14px] font-semibold bg-foreground text-background hover:bg-foreground/90 transition-colors"
          >
            Sign in
          </Link>
        )}
      </div>

    </div>
    </aside>
  )

}
