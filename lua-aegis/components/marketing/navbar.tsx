'use client'

import Link                       from 'next/link'
import { motion }                 from 'motion/react'
import { AegisLogo }              from '@/components/icons/aegis_logo'
import { useSession }             from '@/components/layout/topbar'

// - marketing-only navbar. the global dashboard <Topbar /> bails on `/` (see __DEV_TOPBAR_HIDDEN_   - \\
// -  PREFIXES in layout_components.tsx) so this is the sole header on the landing surface.            - \\
// -                                                                                                    - \\
// - layout: bare brand on the left (mark + wordmark, no wrapping chip), plain text nav links pushed     - \\
// -  to the right, then the session-aware CTA.                                                          - \\

interface nav_item {
  label : string
  href  : string          // - route path, or '#<id>' for an in-page section - \\
  scroll: string | null   // - section id for smooth-scroll, or null for a real route - \\
}

// - real destinations on this site. - \\
const __nav_items: nav_item[] = [
  { label: 'Features', href: '#features', scroll: 'features' },
  { label: 'Pricing',  href: '#pricing',  scroll: 'pricing'  },
  { label: 'FAQ',      href: '#faq',      scroll: 'faq'      },
  { label: 'Docs',     href: '/docs',     scroll: null       },
]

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
 * @description fixed marketing navbar — bare brand on the left, plain text nav links plus a
 *   session-aware CTA on the right.
 * @returns {JSX.Element}
 */
export function MarketingNavbar() {

  const { user } = useSession()

  // - signed-in visitors get a direct route into the app; everyone else gets the sign-up CTA. - \\
  const __cta = user
    ? { label: 'Dashboard',   href: '/dashboard'        }
    : { label: 'Get started', href: '/login?tab=signup' }

  return (
    <motion.header
      initial   ={{ y: -16, opacity: 0 }}
      animate   ={{ y: 0, opacity: 1 }}
      transition={{ duration: 0.5, ease: [0.16, 1, 0.3, 1] }}
      className ="fixed inset-x-0 top-0 z-50 pt-4"
    >
      <div className="mx-auto flex max-w-6xl items-center justify-between px-3 md:px-5">

        {/* - left: pure brand — logo mark + wordmark, no frame - */}
        <Link
          href     ="/"
          onClick  ={(e) => { e.preventDefault(); scroll_to('top') }}
          className="flex shrink-0 items-center gap-2.5"
        >
          <AegisLogo className="size-5 text-white" />
          <span className="text-[15px] font-medium text-white" style={{ letterSpacing: '-0.2px' }}>
            Lua Aegis
          </span>
        </Link>

        {/* - right: text nav links · session CTA - */}
        <div className="flex items-center gap-5 md:gap-7">

          <nav className="hidden items-center gap-7 md:flex">
            {__nav_items.map((item) => (
              <a
                key      ={item.label}
                href     ={item.href}
                onClick  ={item.scroll ? (e) => { e.preventDefault(); scroll_to(item.scroll as string) } : undefined}
                className="text-[14px] text-white/60 transition-colors duration-200 hover:text-white"
              >
                {item.label}
              </a>
            ))}
          </nav>

          {/* - session-aware primary CTA - */}
          <Link
            href     ={__cta.href}
            className="shrink-0 rounded-full border border-white/[0.12] bg-white/[0.06] px-4 py-1.5 text-[13px] text-white/90 shadow-[0_8px_32px_rgba(0,0,0,0.45)] backdrop-blur-xl transition-colors duration-200 hover:bg-white/[0.11] hover:text-white"
          >
            {__cta.label}
          </Link>

        </div>

      </div>
    </motion.header>
  )

}
