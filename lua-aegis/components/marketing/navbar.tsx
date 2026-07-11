'use client'

import Link                       from 'next/link'
import { usePathname }            from 'next/navigation'
import { motion }                 from 'motion/react'
import { AegisLogo }              from '@/components/icons/aegis_logo'
import { useSession }             from '@/components/layout/topbar'
import { scroll_to_top, scroll_to_section } from '@/lib/marketing_scroll'

// - marketing-only navbar. the global dashboard <Topbar /> bails on `/` (see __DEV_TOPBAR_HIDDEN_   - \\
// -  PREFIXES in layout_components.tsx) so this is the sole header on the landing surface.            - \\
// -                                                                                                    - \\
// - layout: bare brand on the left (mark + wordmark, no wrapping chip), plain text nav links pushed     - \\
// -  to the right, then the session-aware CTA.                                                          - \\

interface nav_item {
  label  : string
  href   : string          // - real route, or '/#<id>' for a landing-page section - \\
  section: string | null   // - landing section id for smooth-scroll, or null for a real route - \\
}

// - real destinations. section links are absolute (`/#id`) so they resolve from ANY marketing page   - \\
// -  (terms / privacy / cookies), not just `/`. on `/` we intercept the click for a Lenis-smooth       - \\
// -  in-page scroll; elsewhere the Link navigates home and the landing page scrolls there on arrival.   - \\
const __nav_items: nav_item[] = [
  { label: 'Features', href: '/#features', section: 'features' },
  { label: 'Pricing',  href: '/#pricing',  section: 'pricing'  },
  { label: 'FAQ',      href: '/#faq',      section: 'faq'      },
  { label: 'Docs',     href: '/docs',      section: null       },
]

/**
 * @description fixed marketing navbar — bare brand on the left, plain text nav links plus a
 *   session-aware CTA on the right.
 * @returns {JSX.Element}
 */
export function MarketingNavbar() {

  const { user }   = useSession()
  const pathname   = usePathname()

  // - on `/` we intercept section clicks for a Lenis-smooth in-page scroll; on every other marketing  - \\
  // -  page the links navigate home to `/#section` (and the brand logo goes home too) — the landing    - \\
  // -  page scrolls to the section on arrival, see smooth_scroll_provider.                             - \\
  const on_landing = pathname === '/'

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
          onClick  ={on_landing ? (e) => { e.preventDefault(); scroll_to_top() } : undefined}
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
              <Link
                key      ={item.label}
                href     ={item.href}
                scroll   ={item.section ? false : undefined}
                onClick  ={item.section && on_landing ? (e) => { e.preventDefault(); scroll_to_section(item.section as string) } : undefined}
                className="font-geist-mono text-[13px] tracking-tight text-white/60 transition-colors duration-200 hover:text-white"
              >
                {item.label}
              </Link>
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
