'use client'

import Link                       from 'next/link'
import { useEffect, useState }    from 'react'
import { motion }                 from 'motion/react'
import { AegisLogo }              from '@/components/icons/aegis_logo'
import { useSession }             from '@/components/layout/topbar'
import '@/components/styles/glow_border.css'

// - marketing-only navbar. the global dashboard <Topbar /> bails on `/` (see __DEV_TOPBAR_HIDDEN_   - \\
// -  PREFIXES in layout_components.tsx) so this is the sole header on the landing surface. layout:    - \\
// -  brand left · pill nav (centered on desktop, beside the logo on mobile) · CTA right. the active   - \\
// -  tab + CTA wear a rotating emerald glow stroke (.glow-border in glow_border.css). the CTA flips   - \\
// -  to "Dashboard" when a session is present.                                                        - \\

interface nav_item {
  label : string
  target: string   // - section id, or 'top' for the hero - \\
}

const __nav_items: nav_item[] = [
  { label: 'Home',     target: 'top'      },
  { label: 'Features', target: 'features' },
  { label: 'Pricing',  target: 'pricing'  },
  { label: 'FAQ',      target: 'faq'      },
]

// - section ids tracked by the scroll-spy, in document order. 'top' (hero) is the implicit default. - \\
const __spy_ids = ['features', 'pricing', 'faq']

type lenis_window = Window & { __lenis?: { scrollTo: (t: number | HTMLElement, o?: { offset?: number }) => void } }

/**
 * @description smooth-scroll to a section (or the top), preferring the page's Lenis instance and
 *   falling back to native smooth scroll when it isn't mounted.
 * @param {string} target - section id, or 'top'
 * @returns {void}
 */
function scroll_to(target: string): void {

  const lenis = (window as lenis_window).__lenis

  if (target === 'top') {
    if (lenis) lenis.scrollTo(0)
    else       window.scrollTo({ top: 0, behavior: 'smooth' })
    return
  }

  const el = document.getElementById(target)
  if (!el) return
  if (lenis) lenis.scrollTo(el, { offset: -88 })
  else       el.scrollIntoView({ behavior: 'smooth' })

}

/**
 * @description fixed marketing navbar with brand, pill nav (scroll-spy active state + rotating glow),
 *   and a session-aware CTA. responsive: the wordmark hides and the pills sit beside the logo on mobile.
 * @returns {JSX.Element}
 */
export function MarketingNavbar() {

  const { user }                 = useSession()
  const [active, set_active]     = useState<string>('top')
  const [scrolled, set_scrolled] = useState<boolean>(false)

  // - signed-in visitors get a direct route into the app; everyone else gets the sign-up CTA. - \\
  const __cta = user
    ? { label: 'Dashboard',   href: '/dashboard'        }
    : { label: 'Get started', href: '/login?tab=signup' }

  // - firm the pill surfaces up a touch once the page leaves the very top. the bar stays pinned       - \\
  // - (fixed) the whole time; Lenis drives real window scroll so scrollY + the event are live.        - \\
  useEffect(() => {

    const on_scroll = () => set_scrolled(window.scrollY > 12)
    on_scroll()
    window.addEventListener('scroll', on_scroll, { passive: true })
    return () => window.removeEventListener('scroll', on_scroll)

  }, [])

  // - scroll-spy: a section becomes active once it crosses the viewport's vertical band. when none   - \\
  // - of the tracked sections are in the band (i.e. still in the hero) the active item is 'top'.      - \\
  useEffect(() => {

    const els = __spy_ids
      .map((id) => document.getElementById(id))
      .filter((el): el is HTMLElement => el !== null)

    if (els.length === 0) return

    const visible = new Set<string>()

    const io = new IntersectionObserver((entries) => {

      for (const e of entries) {
        if (e.isIntersecting) visible.add(e.target.id)
        else                  visible.delete(e.target.id)
      }

      const ordered = __spy_ids.filter((id) => visible.has(id))
      set_active(ordered.length ? ordered[ordered.length - 1] : 'top')

    }, { rootMargin: '-45% 0px -50% 0px', threshold: 0 })

    els.forEach((el) => io.observe(el))
    return () => io.disconnect()

  }, [])

  const __pill_surface = scrolled
    ? 'border-white/[0.10] bg-white/[0.07] shadow-[0_10px_40px_rgba(0,0,0,0.6)]'
    : 'border-white/[0.08] bg-white/[0.04] shadow-[0_8px_32px_rgba(0,0,0,0.45)]'

  return (
    <motion.header
      initial   ={{ y: -16, opacity: 0 }}
      animate   ={{ y: 0, opacity: 1 }}
      transition={{ duration: 0.5, ease: [0.16, 1, 0.3, 1] }}
      className ="fixed inset-x-0 top-0 z-50 pt-4"
    >
      <div className="relative mx-auto flex max-w-6xl items-center justify-between px-3 md:px-5">

        {/* - left cluster: brand + (on mobile) the pill nav sitting right of the logo - */}
        <div className="flex min-w-0 items-center gap-3.5 md:gap-2.5">

          <Link
            href     ="/"
            onClick  ={(e) => { e.preventDefault(); scroll_to('top') }}
            className="flex items-center gap-2.5 shrink-0"
          >
            <AegisLogo className="h-5 w-5 text-white" />
            {/* - wordmark is desktop-only; mobile keeps just the mark to make room for the pills - */}
            <span className="hidden text-[15px] text-white/90 md:inline" style={{ letterSpacing: '-0.2px', fontWeight: 600 }}>
              Lua Aegis
            </span>
          </Link>

          {/* - pill nav: in-flow beside the logo on mobile, absolutely centered on desktop - */}
          <nav className={`flex items-center gap-0.5 rounded-full border p-0.5 backdrop-blur-xl backdrop-saturate-150 transition-colors duration-300 md:absolute md:left-1/2 md:-translate-x-1/2 md:p-1 ${__pill_surface}`}>
            {__nav_items.map((item) => {

              const is_active = active === item.target

              return (
                <a
                  key      ={item.target}
                  href     ={item.target === 'top' ? '/' : `#${item.target}`}
                  onClick  ={(e) => { e.preventDefault(); scroll_to(item.target) }}
                  className={`relative rounded-full px-2.5 py-1 text-[12px] transition-colors duration-200 md:px-4 md:py-1.5 md:text-[13px] ${is_active ? 'glow-border text-white' : 'text-white/55 hover:text-white/85'}`}
                >
                  {is_active && (
                    <motion.span
                      layoutId  ="mkt-nav-active"
                      transition={{ type: 'spring', stiffness: 380, damping: 32 }}
                      className ="absolute inset-0 rounded-full border border-white/[0.07] bg-white/[0.10]"
                    />
                  )}
                  <span className="relative z-10">{item.label}</span>
                </a>
              )

            })}
          </nav>

        </div>

        {/* - right: session-aware CTA pill with the rotating glow stroke - */}
        <Link
          href     ={__cta.href}
          className="glow-border shrink-0 rounded-full border border-white/[0.12] bg-white/[0.06] px-3.5 py-1 text-[12px] text-white/90 shadow-[0_8px_32px_rgba(0,0,0,0.45)] backdrop-blur-xl transition-colors duration-200 hover:bg-white/[0.11] hover:text-white md:px-4 md:py-1.5 md:text-[13px]"
        >
          {__cta.label}
        </Link>

      </div>
    </motion.header>
  )

}
