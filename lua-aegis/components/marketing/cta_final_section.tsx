'use client'

import Link                       from 'next/link'
import { motion }                 from 'motion/react'
import { MARKETING_CTA_FINAL }    from '@/lib/marketing_content'

// - section 8 — closing CTA. left-aligned to match pricing + FAQ. headline mirrors the hero's     - \\
// -  "neutral text + emerald brand" two-line composition so the page closes on the same visual      - \\
// -  beat it opened on.                                                                              - \\
// -  CTA arrows render as a local inline SVG (line + chevron) instead of a solar-icons component.    - \\
// -  this is intentional for the closing CTAs — the thinner stroke reads better against the         - \\
// -  oversized display headline above.                                                                - \\

// - inline arrow icon used on the closing CTA pills. line + chevron, hover-shifts on the parent's   - \\
// -  group-hover state.                                                                              - \\
function __CTAArrow() {

  return (
    <svg
      width          ="14"
      height         ="14"
      viewBox        ="0 0 24 24"
      fill           ="none"
      stroke         ="currentColor"
      strokeWidth    ="2.2"
      strokeLinecap  ="round"
      strokeLinejoin ="round"
      className      ="transition-transform group-hover:translate-x-0.5"
    >
      <path d="M5 12h14M13 5l7 7-7 7" />
    </svg>
  )

}

const __viewport     = { once: true, amount: 0.1 } as const
const __ease_smooth  : [number, number, number, number] = [0.22, 1, 0.36, 1]

const __line_variants = {
  hidden  : { opacity: 0, y: 18, filter: 'blur(4px)' },
  visible : { opacity: 1, y: 0,  filter: 'blur(0px)' },
}

/**
 * @description landing-page section 8 — closing CTA, mirrors hero composition
 * @returns {JSX.Element}
 */
export function MarketingCTAFinalSection() {

  const { headline, primary, secondary } = MARKETING_CTA_FINAL

  return (
    <section className="relative isolate overflow-hidden pt-10 pb-16 sm:pt-14 sm:pb-20 lg:pt-16 lg:pb-24">

      {/* - radial gradient pinned to bottom — matches the hero's bg so the page bookends visually. - */}
      <div
        aria-hidden ="true"
        className   ="absolute inset-0 -z-10 size-full"
        style       ={{ background: 'radial-gradient(125% 125% at 50% 100%, transparent 0%, #000 75%)' }}
      />

      <div className="mx-auto max-w-6xl px-6">

        <motion.div
          initial     ="hidden"
          whileInView ="visible"
          viewport    ={__viewport}
          transition  ={{ delayChildren: 0.1, staggerChildren: 0.16 }}
          className   ="max-w-4xl text-left"
        >

          {/* - massive display headline. line1 + brand stack vertically on every breakpoint so the - */}
          {/* -  composition reads like the screenshot reference (two stacked oversize lines).        - */}
          <motion.h2
            variants    ={__line_variants}
            transition  ={{ duration: 1, ease: __ease_smooth }}
            className   ="font-normal text-5xl text-white sm:text-6xl md:text-7xl lg:text-8xl"
            style       ={{ letterSpacing: '-3px', lineHeight: 1 }}
          >
            <span className="block">{headline.line1}</span>
            <span className="block text-emerald-400">{headline.line2_brand}</span>
          </motion.h2>

          {/* - CTAs: white pill primary + ghost secondary, identical to the hero. - */}
          <motion.div
            variants    ={__line_variants}
            transition  ={{ duration: 0.85, ease: __ease_smooth }}
            className   ="mt-10 flex flex-wrap items-center gap-2 sm:mt-12"
          >

            <div className="rounded-full border border-white/[0.1] bg-white/[0.05] p-0.5">
              <Link
                href      ={primary.href}
                className ="group inline-flex h-9 items-center gap-1.5 rounded-full bg-white px-4 font-medium text-black text-sm transition-colors hover:bg-white/90"
              >
                <span className="text-nowrap">{primary.label}</span>
                <__CTAArrow />
              </Link>
            </div>

            <Link
              href      ={secondary.href}
              className ="group inline-flex h-9 items-center gap-1.5 rounded-full px-3 font-medium text-sm text-white/85 transition-colors hover:bg-white/6 hover:text-white"
            >
              <span className="text-nowrap">{secondary.label}</span>
              <__CTAArrow />
            </Link>

          </motion.div>

        </motion.div>

      </div>

    </section>
  )

}
