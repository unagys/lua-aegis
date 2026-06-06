'use client'

// - dashboard mobile nav — left, full-height panel (whop-style push drawer). sits fixed BEHIND the - \\
// - page content (DashboardShell, z-40); when open, the content card shifts right + scales, exposing - \\
// - this panel. session is passed as props to avoid an import cycle with layout_components.           - \\
import { Fragment, Suspense, useMemo } from 'react'
import { motion, type Variants }     from 'motion/react'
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

// - staggered reveal for the menu — items cascade in (fade + rise + de-blur) as the page card slides - \\
// - away, and reverse out on close. premium, spring-driven per item. direction-aware: the cascade    - \\
// - flows FROM the edge nearest the user's scroll position (bottom-scrolled → bottom item first), so  - \\
// - the reveal feels like it originates from where they're looking. `dir` rides in via motion custom. - \\
type stagger_dir = 'top' | 'bottom'

const __panel: Variants = {
  open  : (dir: stagger_dir) => ({ transition: { staggerChildren: 0.05, delayChildren: 0.06, staggerDirection: dir === 'bottom' ? -1 : 1 } }),
  closed: (dir: stagger_dir) => ({ transition: { staggerChildren: 0.03, staggerDirection: dir === 'bottom' ?  1 : -1 } }),
}
const __panel_group: Variants = {
  open  : (dir: stagger_dir) => ({ transition: { staggerChildren: 0.045, delayChildren: 0.02, staggerDirection: dir === 'bottom' ? -1 : 1 } }),
  closed: (dir: stagger_dir) => ({ transition: { staggerChildren: 0.03, staggerDirection: dir === 'bottom' ?  1 : -1 } }),
}
const __panel_item: Variants = {
  open  : { opacity: 1, y: 0, filter: 'blur(0px)', transition: { type: 'spring', stiffness: 420, damping: 34 } },
  closed: (dir: stagger_dir) => ({ opacity: 0, y: dir === 'bottom' ? 10 : -10, filter: 'blur(3px)' }),
}

/**
 * @description left full-height dashboard mobile push-drawer — brand header, nav list, resources, account pill
 * @param {{ user, sign_out, open, on_close }} props
 * @param {session_user | null}    props.user      - current session user (null when logged out)
 * @param {() => Promise<void>}     props.sign_out  - sign-out action from useSession
 * @param {boolean}                 props.open      - whether the drawer is revealed
 * @param {() => void}              props.on_close  - closes the shared nav state
 * @param {stagger_dir}             props.direction - cascade origin ('top'|'bottom') from scroll pos
 * @returns {JSX.Element}
 */
interface drawer_props {
  user     : session_user | null
  sign_out : () => Promise<void>
  open     : boolean
  on_close : () => void
  direction: stagger_dir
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
  direction,
}: drawer_props) {

  const nav        = useResolvedNav()
  const greeting   = useMemo(() => {
    const h = new Date().getHours()
    if (h < 12) return 'Good Morning'
    if (h < 18) return 'Good Afternoon'
    return 'Good Evening'
  }, [])
  const avatar_url = user?.avatar
    ? `https://cdn.discordapp.com/avatars/${user.discord_id}/${user.avatar}.png?size=64`
    : null

  // - single sub-item row — indented with connector, brighter text when active. consumes the     - \\
  // - normalized shape from useResolvedNav so we don't reach into per-hook types.                  - \\
  const sub_link = (sub: resolved_sub_item) => (
    <motion.div key={sub.id} variants={__panel_item}>
      <Link
        href     ={sub.href}
        onClick  ={on_close}
        className={cn(
          'flex items-center gap-2.5 w-full pl-9 pr-3 py-2 rounded-xl text-[13.5px] font-normal transition-colors',
          sub.active
            ? 'text-white/85'
            : 'text-white/45 hover:text-white/75',
        )}
      >
        <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={cn('shrink-0', sub.active ? 'opacity-80' : 'opacity-60')}>
          <path d="M3 2v5.5a2 2 0 0 0 2 2h6.5" />
          <path d="m9 7 3 2.5-3 2.5" />
        </svg>
        <span className="truncate">{sub.label}</span>
      </Link>
    </motion.div>
  )

  // - shared row markup — one parent button + (optional) expanded children. parented behaviour is - \\
  // - declared once in lib/use_resolved_nav.ts; adding a new parent doesn't touch this file.       - \\
  const render_row = (item: nav_item) => {
    const active = nav.is_active(item)
    const subs   = nav.sub_items(item.href)
    return (
      <Fragment key={item.href}>
        <motion.div variants={__panel_item}>
          <Link
            href     ={item.href}
            onClick  ={on_close}
            className={cn(
              'flex items-center gap-3.5 w-full px-3 py-3 rounded-2xl text-[15px] font-normal transition-colors',
              active
                ? 'bg-white/7 text-white'
                : 'text-white/50 hover:bg-white/4 hover:text-white/70',
            )}
          >
            {item.icon(active)}
            <span>{item.label}</span>
            {active && <span className="ml-auto w-1.5 h-1.5 rounded-full bg-success shrink-0" />}
          </Link>
        </motion.div>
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
      custom  ={direction}
      className={cn(
        'absolute inset-y-0 left-0 w-[67%] flex flex-col overflow-hidden',
        'px-5 pt-[calc(env(safe-area-inset-top,0px)+1.5rem)] pb-[calc(env(safe-area-inset-bottom,0px)+1.25rem)]',
      )}
    >

      {/* - HEADER ROW — logo + brand name - */}
      <motion.div variants={__panel_item} className="shrink-0 flex items-center gap-2.5">
        <AegisLogo className="w-6 h-6 text-white" />
        <span className="text-[17px] font-normal text-white" style={{ letterSpacing: '-0.7px' }}>Lua Aegis</span>
      </motion.div>

      {/* - BODY — scrollable nav + resources, nested stagger. Settings is now a regular nav row with - */}
      {/* - its 5 sub-tabs expanded inline when active (mirrors the desktop sidebar's parented layout).  - */}
      <motion.div variants={__panel_group} className="flex-1 min-h-0 overflow-y-auto scrollbar-hide mt-7 flex flex-col gap-0.5">
        {__nav_items.filter(i => !i.operator_only || user?.discord_id === __OPERATOR_DISCORD_ID).map((item, idx) => (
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

        <motion.p variants={__panel_item} className="px-3 pb-1 pt-5 text-[11px] font-medium text-white/40 tracking-wide">
          Resources
        </motion.p>
        {__resource_items.map(render_row)}
      </motion.div>

      {/* - FOOTER — account pill opens a HeroUI popover (Settings + Sign out), or sign-in. Trigger - */}
      {/* - needs w-full: it wraps the button in a fit-content div, so the button's w-full alone     - */}
      {/* - only fills that shrunken wrapper → card hugs its content unless the trigger stretches.    - */}
      <motion.div variants={__panel_item} className="shrink-0 pt-4">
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
                className   ="group relative overflow-hidden flex items-center gap-3 w-full px-3 py-2.5 rounded-2xl bg-white/[0.04] hover:bg-white/[0.07] transition-colors"
              >
                {/* cursor-following glow — border ring + soft spotlight fill (fades in on hover) */}
                <span
                  aria-hidden
                  className="pointer-events-none absolute inset-0 rounded-2xl opacity-0 group-hover:opacity-100 transition-opacity duration-300"
                  style    ={{
                    padding            : '1px',
                    background          : 'radial-gradient(140px circle at var(--gx,50%) var(--gy,50%), rgba(140,150,255,0.55), transparent 65%)',
                    WebkitMask          : 'linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0)',
                    WebkitMaskComposite : 'xor',
                    maskComposite       : 'exclude',
                  }}
                />
                <span
                  aria-hidden
                  className="pointer-events-none absolute inset-0 rounded-2xl opacity-0 group-hover:opacity-100 transition-opacity duration-300"
                  style    ={{ background: 'radial-gradient(120px circle at var(--gx,50%) var(--gy,50%), rgba(140,150,255,0.12), transparent 70%)' }}
                />
                <Avatar size="sm" className="w-8 h-8 text-[12px] shrink-0 relative">
                  <DiscordAvatarImage src={avatar_url} discord_id={user.discord_id} alt={user.username} />
                  <Avatar.Fallback>{user.username[0]?.toUpperCase() ?? '?'}</Avatar.Fallback>
                </Avatar>
                <div className="relative min-w-0 flex flex-col items-start flex-1">
                  <span className="text-[12px] text-white/35 leading-none mb-0.5">{greeting}</span>
                  <span className="text-[14px] font-medium text-white/85 truncate leading-none">{user.username}</span>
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
