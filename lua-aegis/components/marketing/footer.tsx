'use client'

import Link                                  from 'next/link'
import { motion }                            from 'motion/react'
import { FooterSocials }                     from '@/components/marketing/footer_socials'
import { MARKETING_FOOTER }                  from '@/lib/marketing_content'

// - landing-page closing footer. combined closing-CTA + footer in one big rounded card on a soft        - \\
// -  emerald gradient-mesh background:                                                                    - \\
// -   top    — oversized two-line CTA headline + a single "Contact us" pill.                              - \\
// -   middle — footer row: link columns (left) + social chips (right).                                    - \\
// -   bottom — centered copyright + legal links.                                                          - \\
// -                                                                                                        - \\
// - this is the heavy "landing only" footer. other marketing pages (legal, pricing) use the lighter      - \\
// -  MarketingFooterMini instead — see components/marketing/footer_mini.tsx.                              - \\
// -                                                                                                        - \\
// - background reuses the hero's halftone dot-glow motif instead of a pastel gradient mesh: a single  - \\
// -  emerald glow pinned behind the CTA heading (top-left), carved into dots through the same fine      - \\
// -  grid mask as MarketingHeroBackground. it fades out well before the link columns + copyright, so    - \\
// -  that text always sits on near-black — no runtime cost, no blur filter.                             - \\

const __viewport = { once: true, amount: 0.25 } as const
const __ease     : [number, number, number, number] = [0.22, 1, 0.36, 1]

const __footer_base = '#03100b'

const __footer_glow =
  'radial-gradient(46% 58% at 20% 18%, rgba(52,211,153,0.30) 0%, rgba(52,211,153,0.10) 46%, transparent 72%)'

// - same dot field + mask technique as the hero background, just static (the card's own reveal - \\
// -  animation already carries the entrance). - \\
const __footer_dot_field =
  'radial-gradient(46% 58% at 20% 18%, rgba(190,255,218,0.85), rgba(74,222,128,0.5) 30%, rgba(74,222,128,0) 66%)'
const __footer_dot_mask = 'radial-gradient(circle at center, #000 1.2px, transparent 1.7px)'

/**
 * @description landing-page closing card — merged final CTA + footer on an emerald gradient mesh
 * @returns {JSX.Element}
 */
export function MarketingFooter() {

  const { cta, copyright, socials, columns, legal_links } = MARKETING_FOOTER

  return (
    <footer className="relative bg-black px-3 pb-8 sm:px-6 sm:pb-12">

      <motion.div
        initial     ={{ opacity: 0, y: 24, filter: 'blur(6px)' }}
        whileInView ={{ opacity: 1, y: 0,  filter: 'blur(0px)' }}
        viewport    ={__viewport}
        transition  ={{ duration: 0.9, ease: __ease }}
        className   ="relative isolate mx-auto max-w-6xl overflow-hidden rounded-[40px] border border-white/[0.08]"
        style       ={{ background: __footer_base }}
      >

        <div aria-hidden="true" className="pointer-events-none absolute inset-0" style={{ background: __footer_glow }} />
        <div
          aria-hidden ="true"
          className   ="pointer-events-none absolute inset-0"
          style       ={{
            background        : __footer_dot_field,
            WebkitMaskImage   : __footer_dot_mask,
            maskImage         : __footer_dot_mask,
            WebkitMaskSize    : '5px 5px',
            maskSize          : '5px 5px',
          }}
        />

        <div className="relative px-7 py-9 sm:px-12 sm:py-11 lg:px-16">

          {/* !!! CLOSING CTA !!! */}

          {/* - heading holds the left edge, the action sits bottom-right on sm and up - \\ */}
          <div className="flex flex-col gap-8 sm:flex-row sm:items-end sm:justify-between sm:gap-10">

            <h2
              className ="max-w-2xl text-pretty font-normal text-3xl text-white sm:text-4xl lg:text-5xl"
              style     ={{ letterSpacing: '-1.5px', lineHeight: 0.98 }}
            >
              <span className="block">{cta.line1}</span>
              <span className="block">{cta.line2}</span>
            </h2>

            <div className="shrink-0 sm:text-right">
              <motion.div
                className   ="inline-block rounded-full"
                whileHover  ={{ scale: 1.03 }}
                whileTap    ={{ scale: 0.97 }}
                transition  ={{ type: 'spring', stiffness: 400, damping: 22 }}
              >
                <Link
                  href      ={cta.button.href}
                  className ="inline-flex h-10 items-center rounded-full bg-white px-5 font-medium text-[13px] text-black shadow-[0_8px_30px_rgba(0,0,0,0.25)] transition-colors hover:bg-white/90"
                >
                  {cta.button.label}
                </Link>
              </motion.div>
            </div>

          </div>

          {/* !!! FOOTER ROW — LINK COLUMNS + SOCIAL CHIPS !!! */}

          <div className="mt-12 flex flex-col gap-10 sm:mt-16 sm:flex-row sm:items-start sm:justify-between">

            <div className="grid grid-cols-3 gap-8 sm:gap-12">
              {columns.map(col => (
                <div key={col.heading}>
                  <div
                    className ="font-sans font-semibold text-[12px] tracking-tight text-white"
                    style     ={{ letterSpacing: '-0.1px' }}
                  >
                    {col.heading}
                  </div>
                  <ul className="mt-4 flex flex-col gap-3">
                    {col.links.map(link => (
                      <li key={link.label}>
                        <Link
                          href      ={link.href}
                          className ="text-[13px] text-white/70 transition-colors hover:text-white"
                        >
                          {link.label}
                        </Link>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>

            <FooterSocials socials={socials} />

          </div>

          {/* !!! COPYRIGHT + LEGAL !!! */}

          <div className="mt-10 flex flex-col items-center gap-3 border-t border-white/[0.08] pt-6">
            <div className="text-[12.5px] text-white/65">
              {copyright}
            </div>
            <div className="flex flex-wrap justify-center gap-x-6 gap-y-2 text-[12.5px]">
              {legal_links.map(link => (
                <Link
                  key       ={link.label}
                  href      ={link.href}
                  className ="text-white/65 transition-colors hover:text-white"
                >
                  {link.label}
                </Link>
              ))}
            </div>
          </div>

        </div>

      </motion.div>

    </footer>
  )

}
