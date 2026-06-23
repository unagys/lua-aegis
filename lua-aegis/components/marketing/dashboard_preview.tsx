'use client'

// - marketing hero dashboard preview — renders the REAL dashboard shell + overview view with curated - \\
// - mock data, then AUTO-SCROLLS the page top→bottom on a smooth loop (like the old preview clip) so   - \\
// - the whole dashboard is shown without any interaction. fully non-interactive (`inert` +             - \\
// - pointer-events-none): no click / hover / tab / zoom / keyboard. client-only (next/dynamic ssr:false - \\
// - from hero.tsx) so the chart engine + globe.json stay out of the initial landing bundle.            - \\
// -                                                                                                      - \\
// - DESKTOP-ON-ANY-SCREEN: the dashboard is rendered at a FIXED desktop width (1280) with force_desktop - \\
// - (4-col grid + visible sidebar), then CSS-scaled to fit the frame. so even on mobile the preview is  - \\
// - the true desktop layout shrunk down — not a collapsed responsive view. "Operator" section hidden.   - \\
import { useEffect, useMemo, useRef, useState } from 'react'
import { motion, useReducedMotion }    from 'motion/react'
import { AltArrowDown }                 from '@solar-icons/react'
import { DashboardOverview }            from '@/components/dashboard/dashboard_overview'
import { SidebarView }                  from '@/components/layout/sidebar'
import { get_plan }                     from '@/components/layout/layout_components'
import type { session_user }            from '@/components/layout/layout_components'
import { __nav_items }                  from '@/lib/nav_items'
import { AegisLogo }                    from '@/components/icons/aegis_logo'
import { cn }                           from '@/lib/utils'
import { build_preview_data }           from '@/components/marketing/dashboard_preview_data'

// - identity for the sidebar profile hero + topbar pill: real Discord account (1118453649727823974). - \\
// - avatar hash is static (no `a_` prefix) → .png. cdn.discordapp.com is allowlisted in next.config.   - \\
const __preview_user: session_user = {
  sub       : 'preview',
  discord_id: '1118453649727823974',
  username  : '7M Context',
  handle    : '@v32encrypt',
  email     : null,
  avatar    : 'dac85d9babedc968b00e1afb7625b910',
  role      : 'max',
}

const __avatar_url = `https://cdn.discordapp.com/avatars/${__preview_user.discord_id}/${__preview_user.avatar}.png?size=64`

// - mirrors the real topbar's center nav links (layout_components __nav_links) - \\
const __strip_links = ['Dashboard', 'Pricing', 'Docs']

// - fixed desktop render width; the whole preview is scaled by (frame width / this) to fit any screen. - \\
const __desktop_w = 1280

// - seconds for one top→bottom pass; reverse-repeat ping-pongs smoothly back up for a seamless loop. - \\
const __scroll_dur = 22

/**
 * @description static top-strip standing in for the real (fixed, route-aware) Topbar, which bails on
 *   the landing route. reuses the dashboard topbar pill styling so it reads identical inside the frame.
 * @returns {JSX.Element}
 */
function PreviewTopStrip() {

  return (
    <div className="flex items-center h-12 px-3 rounded-full border border-foreground/[0.09] bg-surface">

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
        <div className="flex items-center gap-2 px-1.5 py-1 rounded-full text-foreground/70">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={__avatar_url} alt="" className="w-6 h-6 rounded-full object-cover bg-foreground/10" />
          <span className="text-xs font-medium pr-1">{__preview_user.handle}</span>
          <AltArrowDown size={14} color="currentColor" className="opacity-60" />
        </div>
      </div>

    </div>
  )

}

/**
 * @description full dashboard preview for the marketing hero. renders the shell + overview at a fixed
 *   desktop width and scales it to the frame, so the desktop layout shows on every screen size. the
 *   topbar + sidebar stay pinned while the main column auto-scrolls top→bottom on a loop. non-interactive.
 * @returns {JSX.Element}
 */
export default function DashboardPreview() {

  const { overview, projects, game_icons } = useMemo(() => build_preview_data(), [])
  const __reduce = useReducedMotion()

  // - __scale fits the 1280-wide render into the frame; __max_scroll is the crawl distance (main - \\
  // - content height − its window). a ResizeObserver re-measures both as charts finish sizing.     - \\
  const __outer_ref   = useRef<HTMLDivElement>(null)
  const __win_ref     = useRef<HTMLDivElement>(null)
  const __content_ref = useRef<HTMLDivElement>(null)
  const [__scale,      __set_scale]      = useState(0)
  const [__max_scroll, __set_max_scroll] = useState(0)

  useEffect(() => {

    const __measure = () => {
      const __ow      = __outer_ref.current?.clientWidth     ?? __desktop_w
      __set_scale(__ow / __desktop_w)
      const __win     = __win_ref.current?.clientHeight      ?? 0
      const __content = __content_ref.current?.scrollHeight   ?? 0
      __set_max_scroll(Math.max(0, __content - __win))
    }

    __measure()
    if (typeof ResizeObserver === 'undefined') return

    const __ro = new ResizeObserver(__measure)
    if (__outer_ref.current)   __ro.observe(__outer_ref.current)
    if (__win_ref.current)     __ro.observe(__win_ref.current)
    if (__content_ref.current) __ro.observe(__content_ref.current)

    return () => __ro.disconnect()

  }, [])

  const __animate = (!__reduce && __max_scroll > 0)
    ? { y: -__max_scroll }
    : { y: 0 }

  return (
    // - decorative showcase: `inert` + pointer-events-none make the whole dashboard non-interactive  - \\
    // -  (no click / hover / tab / zoom / keyboard) and drop it from the a11y + tab order. it comes    - \\
    // -  alive via the auto-scroll crawl + hero.tsx's entrance rise + mouse tilt (section-level, so     - \\
    // -  they work through this pointer-events-none layer). aspect matches the parent glass frame.       - \\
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
              isActive    ={(item) => item.href === '/dashboard'}
              subItemsFor ={() => null}
            />

            {/* - scroll window: clips the overview; only its inner wrapper translates (topbar + sidebar stay). - */}
            <main ref={__win_ref} className="relative flex-1 min-w-0 h-full overflow-hidden">
              <motion.div
                ref        ={__content_ref}
                animate    ={__animate}
                transition ={{
                  duration  : __scroll_dur,
                  ease      : 'easeInOut',
                  repeat    : Infinity,
                  repeatType: 'reverse',
                }}
              >
                <DashboardOverview
                  force_desktop
                  overview      ={overview}
                  projects      ={projects}
                  announcements ={[]}
                  game_icons    ={game_icons}
                  loading       ={false}
                />
              </motion.div>
            </main>

          </div>
        </div>
      </div>
    </div>
  )

}
