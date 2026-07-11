'use client'

// - marketing hero dashboard preview — renders the REAL dashboard shell, then AUTO-PLAYS a guided  - \\
// - demo: it cycles through Overview → Projects → Users → Rewards on a loop, crossfading each view   - \\
// - in with a premium fade + rise + blur, while the sidebar's active item follows along. inside      - \\
// - Overview the chart period + script-execution tabs auto-switch (`demo` prop) and Total Executions  - \\
// - ticks up live. fully non-interactive (`inert` + pointer-events-none): no click / hover / tab.      - \\
// -                                                                                                      - \\
// - DESKTOP-ON-ANY-SCREEN: the dashboard is rendered at a FIXED desktop width (1280) with force_desktop - \\
// - (4-col grid + visible sidebar), then CSS-scaled to fit the frame. so even on mobile the preview is  - \\
// - the true desktop layout shrunk down — not a collapsed responsive view. "Operator" section hidden.   - \\
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import { AltArrowDown }                 from '@solar-icons/react'
import { DashboardOverview }            from '@/components/dashboard/dashboard_overview'
import { SidebarView }                  from '@/components/layout/sidebar'
import { get_plan }                     from '@/components/layout/layout_components'
import type { session_user }            from '@/components/layout/layout_components'
import { __nav_items }                  from '@/lib/nav_items'
import { AegisLogo }                    from '@/components/icons/aegis_logo'
import { cn }                           from '@/lib/utils'
import { build_preview_data }           from '@/components/marketing/dashboard_preview_data'
import { PreviewSeedProvider }          from '@/components/marketing/preview_seed'
import { build_preview_users, build_preview_rewards } from '@/components/marketing/dashboard_preview_seeds'
import ScriptsPage                      from '@/app/(dashboard)/scripts/page'
import UsersPage                        from '@/app/(dashboard)/users/page'
import RewardsPage                      from '@/app/(dashboard)/rewards/page'
import type { account_details_response } from '@/models'
import { discord_avatar_url }             from '@/lib/discord_avatar'

// - identity for the sidebar profile hero + topbar pill: real Discord account (1118453649727823974). - \\
// - avatar hash is static (no `a_` prefix) → .png, proxied through assets.luaegis.net.                - \\
const __preview_avatar_hash = 'dac85d9babedc968b00e1afb7625b910'
const __preview_user: session_user = {
  sub       : 'preview',
  discord_id: '1118453649727823974',
  username  : '7M Context',
  handle    : '@v32encrypt',
  email     : null,
  avatar    : __preview_avatar_hash,
  avatar_url: discord_avatar_url('1118453649727823974', __preview_avatar_hash),
  role      : 'max',
}

const __avatar_url = discord_avatar_url(__preview_user.discord_id, __preview_avatar_hash)

// - mirrors the real topbar's center nav links (layout_components __nav_links) - \\
const __strip_links = ['Dashboard', 'Pricing', 'Docs']

// - fixed desktop render width; the whole preview is scaled by (frame width / this) to fit any screen. - \\
const __desktop_w = 1280

// - apple-style ease-out — shared by the view crossfade + overview scroll. - \\
const __ease : [number, number, number, number] = [0.22, 1, 0.36, 1]

// - the guided demo loop: which views, in order, and how long each one dwells before the next. - \\
// -  Overview dwells longest because it scrolls top→bottom through its full report during its turn.  - \\
const __views = ['overview', 'projects', 'users', 'rewards'] as const
type PreviewView = typeof __views[number]

const __view_href: Record<PreviewView, string> = {
  overview: '/dashboard',
  projects: '/scripts',
  users   : '/users',
  rewards : '/rewards',
}

const __dwell_ms: Record<PreviewView, number> = {
  overview: 13_000,
  projects: 10_000,
  users   : 10_000,
  rewards : 10_000,
}

/**
 * @description static top-strip standing in for the real (fixed, route-aware) Topbar, which bails on
 *   the landing route. reuses the dashboard topbar pill styling so it reads identical inside the frame.
 * @returns {JSX.Element}
 */
function PreviewTopStrip() {

  return (
    <div className="flex items-center h-12 px-4 rounded-full border border-foreground/[0.09] bg-surface">

      {/* - logo + brand - */}
      <div className="flex items-center gap-2.5 pl-1 shrink-0">
        <AegisLogo className="w-4 h-4 text-foreground" />
        <span className="text-sm text-foreground/80" style={{ letterSpacing: '-0.1px', fontWeight: 600 }}>
          Lua Aegis
        </span>
      </div>

      {/* - separator - */}
      <div className="mx-3.5 w-px h-4 bg-foreground/[0.15] shrink-0" />

      {/* - nav links - */}
      <div className="flex items-center gap-0.5">
        {__strip_links.map((label, i) => (
          <span
            key      ={label}
            className={cn(
              'px-3.5 py-1.5 rounded-full text-[13px] font-medium',
              i === 0 ? 'text-foreground/90 bg-foreground/[0.1]' : 'text-foreground/45',
            )}
          >
            {label}
          </span>
        ))}
      </div>

      {/* - right: plan chip + user pill (real Discord avatar + handle) - */}
      <div className="ml-auto flex items-center gap-2 shrink-0">
        <span className="inline-flex items-center rounded-full bg-warning/15 text-warning px-2 py-0.5 text-[11px] font-medium">
          {get_plan(__preview_user)}
        </span>
        <div className="flex items-center gap-2 px-2 py-1.5 rounded-full text-foreground/70">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={__avatar_url} alt="" className="w-6 h-6 rounded-full object-cover bg-foreground/10" />
          <span className="text-xs font-medium pr-1.5">{__preview_user.handle}</span>
          <AltArrowDown size={14} color="currentColor" className="opacity-60" />
        </div>
      </div>

    </div>
  )

}

/**
 * @description full dashboard preview for the marketing hero. renders the shell at a fixed desktop
 *   width (scaled to the frame) and auto-plays a guided demo cycling through Overview / Projects /
 *   Users / Rewards with premium crossfades; the topbar + sidebar stay pinned. fully non-interactive.
 * @returns {JSX.Element}
 */
export default function DashboardPreview() {

  const base     = useMemo(() => build_preview_data(), [])
  const __reduce = useReducedMotion()

  // - which demo view is on screen. advances on a per-view timer (reduced-motion → stays on Overview). - \\
  const [__view, __set_view] = useState<PreviewView>('overview')

  // - Total Executions ticks up live while the demo plays, so the headline stat reads as real traffic. - \\
  const [__exc, __set_exc] = useState(base.overview.stats.t_exc)

  // - __scale fits the 1280-wide render into the frame; __max_scroll is the Overview crawl distance. - \\
  const __outer_ref = useRef<HTMLDivElement>(null)
  const __win_ref   = useRef<HTMLDivElement>(null)
  const [__scale,      __set_scale]      = useState(0)
  const [__max_scroll, __set_max_scroll] = useState(0)

  // - feed the (only) changing field back into the shared view without breaking its chart memos: - \\
  // -  reuse every inner array ref, swap just stats.t_exc → only the stat card re-renders, not charts. - \\
  const overview = useMemo(
    () => ({ ...base.overview, stats: { ...base.overview.stats, t_exc: __exc } }),
    [base.overview, __exc],
  )

  // - seed the REAL Projects (/scripts) page with the same curated projects + a mock max-plan account, - \\
  // -  so its actual UI renders in the preview without any network. plan/counter caps drive the cards.  - \\
  const __scripts_seed = useMemo<account_details_response>(() => ({
    account: {
      uuid            : 'preview',
      email           : 'preview@luaegis.net',
      reg_discord_id  : __preview_user.discord_id,
      plan            : 'max',
      reg_date_unix   : 0,
      expiry_date_unix: 0,
      server_region   : 'auto',
      account_id      : 'preview',
      obf_count       : 0,
      obf_period      : null,
      active_keys_count: 899,
      scripts_count    : 5,
      projects_count   : 2,
    },
    projects : base.projects,
    analytics: base.overview,
  }), [base.projects, base.overview])

  // - sample payloads for the REAL Users (/users) + Rewards (/rewards) pages. - \\
  const __users_seed   = useMemo(() => build_preview_users(), [])
  const __rewards_seed = useMemo(() => build_preview_rewards(), [])

  // - STABLE provider value: a fresh object here would change identity on every preview re-render - \\
  // -  (the counter tick), re-running each page's seed effect → Rewards would flash skeleton on loop. - \\
  const __seed_value = useMemo(
    () => ({ scripts: __scripts_seed, users: __users_seed, rewards: __rewards_seed }),
    [__scripts_seed, __users_seed, __rewards_seed],
  )

  // - scale: measure the frame width and divide by the fixed desktop width. ResizeObserver re-fits. - \\
  useEffect(() => {

    const __measure = () => __set_scale((__outer_ref.current?.clientWidth ?? __desktop_w) / __desktop_w)

    __measure()
    if (typeof ResizeObserver === 'undefined') return

    const __ro = new ResizeObserver(__measure)
    if (__outer_ref.current) __ro.observe(__outer_ref.current)
    return () => __ro.disconnect()

  }, [])

  // - advance the demo: after the current view's dwell, step to the next. clears on view change. - \\
  useEffect(() => {

    if (__reduce) return

    const __id = setTimeout(
      () => __set_view(v => __views[(__views.indexOf(v) + 1) % __views.length]),
      __dwell_ms[__view],
    )
    return () => clearTimeout(__id)

  }, [__view, __reduce])

  // - live counter: nudge Total Executions up while Overview is on screen. gated to the overview view - \\
  // -  so it doesn't re-render (and re-animate) the Projects / Users / Rewards pages every tick.       - \\
  useEffect(() => {

    if (__reduce || __view !== 'overview') return

    const __id = setInterval(() => __set_exc(v => v + 4 + Math.floor(Math.random() * 22)), 2_200)
    return () => clearInterval(__id)

  }, [__reduce, __view])

  // - Overview content callback ref: (re)measure the crawl distance each time Overview mounts. the - \\
  // -  parent holds __max_scroll, so it survives the remount → no flash before the scroll re-targets. - \\
  const __scroll_ro = useRef<ResizeObserver | null>(null)
  const __content_cb = useCallback((node: HTMLDivElement | null) => {

    __scroll_ro.current?.disconnect()
    if (!node) return

    const __measure = () => __set_max_scroll(Math.max(0, node.scrollHeight - (__win_ref.current?.clientHeight ?? 0)))
    __measure()
    if (typeof ResizeObserver === 'undefined') return

    __scroll_ro.current = new ResizeObserver(__measure)
    __scroll_ro.current.observe(node)

  }, [])

  return (
    // - decorative showcase: `inert` + pointer-events-none make the whole dashboard non-interactive  - \\
    // -  (no click / hover / tab / zoom / keyboard) and drop it from the a11y + tab order. the guided   - \\
    // -  demo loop drives all motion; hero.tsx's entrance rise + mouse tilt are section-level so they    - \\
    // -  work through this pointer-events-none layer. aspect matches the parent glass frame.             - \\
    <div
      ref       ={__outer_ref}
      className ="dark pointer-events-none relative aspect-[1920/1174] w-full select-none overflow-hidden bg-background text-foreground"
      inert
    >
      {/* - fixed desktop-width render, scaled to fit — so mobile shows the true desktop layout, shrunk. - */}
      <div
        className ="absolute left-0 top-0 origin-top-left"
        style     ={{ width: __desktop_w, transform: `scale(${__scale || 0.0001})` }}
      >
        <div className="flex aspect-[1920/1174] w-full flex-col">

          <div className="px-4 pt-4 shrink-0">
            <PreviewTopStrip />
          </div>

          <div className="px-4 mt-4 flex gap-7 items-start flex-1 min-h-0">

            <SidebarView
              force_visible
              user        ={__preview_user}
              items       ={__nav_items.filter(i => !i.operator_only)}
              isActive    ={(item) => item.href === __view_href[__view]}
              subItemsFor ={() => null}
            />

            {/* - demo stage: each view crossfades in (fade + rise + blur) over the previous, absolute - */}
            {/* -  so they overlap for a clean dissolve. every view then slow-scrolls top→bottom through - */}
            {/* -  its full content over its dwell, so nothing stays clipped.                              - */}
            <main ref={__win_ref} className="relative flex-1 min-w-0 h-full overflow-hidden">
              <AnimatePresence>
                <motion.div
                  key        ={__view}
                  className  ="absolute inset-0 overflow-hidden"
                  initial    ={{ opacity: 0, y: 22, filter: 'blur(10px)' }}
                  animate    ={{ opacity: 1, y: 0,  filter: 'blur(0px)'  }}
                  exit       ={{ opacity: 0, y: -16, filter: 'blur(10px)' }}
                  transition ={{ duration: 0.7, ease: __ease }}
                >
                  <motion.div
                    ref        ={__content_cb}
                    className  ="pr-1"
                    initial    ={{ y: 0 }}
                    animate    ={{ y: __reduce ? 0 : -__max_scroll }}
                    transition ={{ duration: __dwell_ms[__view] / 1000, ease: 'easeInOut' }}
                  >
                    {__view === 'overview' ? (
                      <DashboardOverview
                        demo
                        force_desktop
                        overview      ={overview}
                        projects      ={base.projects}
                        announcements ={[]}
                        game_icons    ={base.game_icons}
                        loading       ={false}
                      />
                    ) : (
                      // - the REAL dashboard pages, seeded with sample data → identical UI, no network. - \\
                      <PreviewSeedProvider value={__seed_value}>
                        {__view === 'projects' && <ScriptsPage />}
                        {__view === 'users'    && <UsersPage />}
                        {__view === 'rewards'  && <RewardsPage />}
                      </PreviewSeedProvider>
                    )}
                  </motion.div>
                </motion.div>
              </AnimatePresence>
            </main>

          </div>
        </div>
      </div>
    </div>
  )

}
