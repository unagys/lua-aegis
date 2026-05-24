'use client'

// - dashboard mobile nav — left, full-height panel (whop-style push drawer). sits fixed BEHIND the - \\
// - page content (DashboardShell, z-40); when open, the content card shifts right + scales, exposing - \\
// - this panel. session is passed as props to avoid an import cycle with layout_components.           - \\
import { Fragment }                  from 'react'
import { motion, type Variants }     from 'motion/react'
import Link                          from 'next/link'
import { usePathname }               from 'next/navigation'
import { Settings, AltArrowRight,
         SettingsMinimalistic,
         Logout }                    from '@solar-icons/react'
import { AegisLogo }                 from '@/components/icons/aegis_logo'
import { __nav_items,
         __resource_items,
         __settings_items }          from '@/lib/nav_items'
import { cn }                        from '@/lib/utils'
import { useManageGuildLink }        from '@/lib/use_manage_guild_link'
import { useProjectSubNav }          from '@/lib/use_project_sub_nav'
import type { nav_item }             from '@/components/layout/sidebar'
import type { session_user }         from '@/components/layout/topbar'
import { DiscordAvatarImage }        from '@/components/discord_avatar'

import { Avatar }                    from '@hui-component/avatar'
import { Popover }                   from '@hui-component/popover'

// - staggered reveal for the menu — items cascade in (fade + rise + de-blur) as the page card slides - \\
// - away, and reverse out on close. premium, spring-driven per item.                                  - \\
const __panel: Variants = {
  open  : { transition: { staggerChildren: 0.05, delayChildren: 0.06 } },
  closed: { transition: { staggerChildren: 0.03, staggerDirection: -1 } },
}
const __panel_group: Variants = {
  open  : { transition: { staggerChildren: 0.045, delayChildren: 0.02 } },
  closed: { transition: { staggerChildren: 0.03, staggerDirection: -1 } },
}
const __panel_item: Variants = {
  open  : { opacity: 1, y: 0, filter: 'blur(0px)', transition: { type: 'spring', stiffness: 420, damping: 34 } },
  closed: { opacity: 0, y: 10, filter: 'blur(3px)' },
}

/**
 * @description left full-height dashboard mobile push-drawer — brand header, nav list, resources, account pill
 * @param {{ user, sign_out, open, on_close }} props
 * @param {session_user | null}    props.user      - current session user (null when logged out)
 * @param {() => Promise<void>}     props.sign_out  - sign-out action from useSession
 * @param {boolean}                 props.open      - whether the drawer is revealed
 * @param {() => void}              props.on_close  - closes the shared nav state
 * @returns {JSX.Element}
 */
export function DashboardMobileDrawer({
  user,
  sign_out,
  open,
  on_close,
}: {
  user    : session_user | null
  sign_out: () => Promise<void>
  open    : boolean
  on_close: () => void
}) {

  const pathname   = usePathname()
  // - the drawer is contextual: on /settings it surfaces the settings sidebar items (no Resources - \\
  // - group); everywhere else it shows the main dashboard nav + Resources.                          - \\
  const is_settings  = pathname.startsWith('/settings')
  const nav_items    = is_settings ? __settings_items : __nav_items
  const manage_guild = useManageGuildLink()    // - sub-item below Discord Bot when on a guild manage page - \\
  const project_nav  = useProjectSubNav()      // - sub-items below Scripts when on a /project/[uuid] page  - \\

  const avatar_url = user?.avatar
    ? `https://cdn.discordapp.com/avatars/${user.discord_id}/${user.avatar}.png?size=64`
    : null

  // - active state matches the desktop sidebar: exact match or path prefix, with parents stepping  - \\
  // - aside when a sub-page owns the active state (Discord Bot ↔ manage page, Scripts ↔ project).   - \\
  const is_active = (item: nav_item) => {
    if (item.href === '/integrations/discord' && manage_guild !== null) return false
    if (item.href === '/scripts'              && project_nav  !== null) return false
    return item.exact ? pathname === item.href : pathname.startsWith(item.href)
  }

  // - subitem link: indented row with connector, brighter text when active (no pill background). - \\
  const sub_link = (key: string, href: string, label: string, active: boolean) => (
    <motion.div key={key} variants={__panel_item}>
      <Link
        href     ={href}
        onClick  ={on_close}
        className={cn(
          'flex items-center gap-2.5 w-full pl-9 pr-3 py-2 rounded-xl text-[13.5px] font-normal transition-colors',
          active
            ? 'text-white/85'
            : 'text-white/45 hover:text-white/75',
        )}
      >
        {/* corner-then-arrow connector */}
        <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={cn('shrink-0', active ? 'opacity-80' : 'opacity-60')}>
          <path d="M3 2v5.5a2 2 0 0 0 2 2h6.5" />
          <path d="m9 7 3 2.5-3 2.5" />
        </svg>
        <span className="truncate">{label}</span>
      </Link>
    </motion.div>
  )

  // - shared row markup for both the nav list + the resources list (each row is a stagger item) - \\
  const render_row = (item: nav_item) => {
    const active                = is_active(item)
    const show_manage_sub       = item.href === '/integrations/discord' && manage_guild !== null
    const show_project_sub      = item.href === '/scripts'              && project_nav  !== null
    const manage_sub_active     = manage_guild !== null && pathname === manage_guild.href
    return (
      <Fragment key={item.href}>
        <motion.div variants={__panel_item}>
          <Link
            href     ={item.href}
            onClick  ={on_close}
            className={cn(
              'flex items-center gap-3.5 w-full px-3 py-3 rounded-2xl text-[15px] font-normal transition-colors',
              active
                ? 'bg-white/[0.07] text-white'
                : 'text-white/50 hover:bg-white/[0.04] hover:text-white/70',
            )}
          >
            {item.icon(active)}
            <span>{item.label}</span>
            {active && <span className="ml-auto w-1.5 h-1.5 rounded-full bg-success shrink-0" />}
          </Link>
        </motion.div>
        {show_manage_sub && manage_guild && sub_link(
          'manage-guild',
          manage_guild.href,
          `Manage ${manage_guild.guild_name ?? '…'}`,
          manage_sub_active,
        )}
        {show_project_sub && project_nav && project_nav.tabs.map(tab => sub_link(
          `project-tab-${tab.id}`,
          tab.href,
          tab.label,
          tab.id === project_nav.active_tab,
        ))}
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
        'fixed inset-0 z-30 bg-[#050506] sm:hidden',
        !open && 'pointer-events-none',
      )}
    >
    {/* - sidebar PANEL — full height, flush to the top/bottom/left edges. transparent (no bg/border): - */}
    {/* - the menu sits directly on the scene; the page card to its right is what reads as elevated.    - */}
    {/* - right edge at 67% sits just left of the page panel (lands at 70%) → 3% gap. padding respects   - */}
    {/* - the notch (top) + home indicator (bottom) safe areas.                                          - */}
    <motion.div
      initial ={false}
      animate ={open ? 'open' : 'closed'}
      variants={__panel}
      className={cn(
        'absolute inset-y-0 left-0 w-[67%] flex flex-col overflow-hidden',
        'px-5 pt-[calc(env(safe-area-inset-top,0px)+1.5rem)] pb-[calc(env(safe-area-inset-bottom,0px)+1.25rem)]',
      )}
    >

      {/* - HEADER ROW — logo + brand name (left) + settings gear (right) - */}
      <motion.div variants={__panel_item} className="shrink-0 flex items-center justify-between">
        <div className="flex items-center gap-2.5">
          <AegisLogo className="w-6 h-6 text-white" />
          <span className="text-[17px] font-normal text-white" style={{ letterSpacing: '-0.7px' }}>Lua Aegis</span>
        </div>
        <Link
          href      ="/settings"
          onClick   ={on_close}
          aria-label="Settings"
          className ="flex items-center justify-center w-9 h-9 rounded-full text-white/55 hover:text-white hover:bg-white/[0.06] transition-colors"
        >
          <Settings size={20} color="currentColor" weight="Linear" />
        </Link>
      </motion.div>

      {/* - BODY — scrollable nav (+ resources on non-settings routes), nested stagger - */}
      <motion.div variants={__panel_group} className="flex-1 min-h-0 overflow-y-auto scrollbar-hide mt-7 flex flex-col gap-0.5">
        {nav_items.map((item, idx) => (
          <Fragment key={item.href}>
            {item.section_title && (
              <motion.p
                variants={__panel_item}
                className={cn(
                  'px-3 pb-1 text-[11px] font-medium text-white/40 tracking-wide',
                  idx > 0 ? 'pt-5' : 'pt-2',
                )}
              >
                {item.section_title}
              </motion.p>
            )}
            {render_row(item)}
          </Fragment>
        ))}

        {!is_settings && (
          <>
            <motion.p variants={__panel_item} className="px-3 pb-1 pt-5 text-[11px] font-medium text-white/40 tracking-wide">
              Resources
            </motion.p>
            {__resource_items.map(render_row)}
          </>
        )}
      </motion.div>

      {/* - FOOTER — account pill opens a HeroUI popover (Settings + Sign out), or sign-in - */}
      <motion.div variants={__panel_item} className="shrink-0 pt-4">
        {user ? (
          <Popover>
            <Popover.Trigger>
              <button
                aria-label="Account menu"
                className ="flex items-center gap-3 w-full px-2.5 py-2.5 rounded-full bg-transparent hover:bg-white/[0.04] transition-colors"
              >
                <Avatar size="sm" className="w-8 h-8 text-[12px] shrink-0">
                  <DiscordAvatarImage src={avatar_url} discord_id={user.discord_id} alt={user.username} />
                  <Avatar.Fallback>{user.username[0]?.toUpperCase() ?? '?'}</Avatar.Fallback>
                </Avatar>
                <span className="text-[14px] font-medium text-white/85 truncate">{user.username}</span>
                <AltArrowRight size={15} color="rgba(255,255,255,0.4)" className="ml-auto shrink-0 -rotate-90" />
              </button>
            </Popover.Trigger>
            <Popover.Content placement="top" aria-label="Account menu">
              <div className="p-1 min-w-[12rem]">
                <Link
                  href     ="/settings"
                  onClick  ={on_close}
                  className="flex items-center gap-2.5 w-full px-3 py-2.5 rounded-lg text-[14px] text-foreground/70 hover:bg-foreground/[0.05] hover:text-foreground transition-colors"
                >
                  <SettingsMinimalistic size={16} color="currentColor" />
                  Settings
                </Link>
                <button
                  onClick  ={sign_out}
                  className="flex items-center gap-2.5 w-full px-3 py-2.5 rounded-lg text-[14px] text-danger hover:bg-foreground/[0.05] transition-colors"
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
            className="flex items-center justify-center w-full px-4 py-3 rounded-full text-[14px] font-semibold bg-white text-[#0f0f11] hover:bg-white/90 transition-colors"
          >
            Sign in
          </Link>
        )}
      </motion.div>

    </motion.div>
    </aside>
  )

}
