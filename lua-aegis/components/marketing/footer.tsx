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
// - the mesh is built from layered static radial gradients (cheap, no runtime cost) plus a couple of     - \\
// -  blurred emerald blobs for organic depth. lower-center stays darker so the footer text reads.         - \\

const __viewport = { once: true, amount: 0.25 } as const
const __ease     : [number, number, number, number] = [0.22, 1, 0.36, 1]

// - emerald gradient mesh. layered radial gradients only — soft by nature, no blur cost. the near-white - \\
// -  highlight (top-right) + saturated emerald pool (left) echo the reference, recolored to brand. the   - \\
// -  dark lower-center pool keeps the footer text legible.                                                - \\
const __mesh_background =
  'radial-gradient(48% 55% at 80% 16%, rgba(209,250,229,0.55) 0%, transparent 62%),' +
  'radial-gradient(55% 60% at 16% 26%, rgba(16,185,129,0.50) 0%, transparent 66%),' +
  'radial-gradient(50% 50% at 50% 30%, rgba(52,211,153,0.32) 0%, transparent 70%),' +
  'radial-gradient(85% 75% at 50% 92%, rgba(2,12,9,0.92) 0%, transparent 72%),' +
  'radial-gradient(120% 120% at 50% 38%, rgba(6,60,44,0.95) 0%, #03100b 100%)'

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
        style       ={{ background: __mesh_background }}
      >

        {/* - extra organic depth: two soft blurred emerald blobs over the base mesh. kept light on blur - */}
        {/* -  radius so they're cheap to paint (the mesh already carries most of the glow).             - */}
        <div aria-hidden="true" className="pointer-events-none absolute inset-0 -z-10">
          <div className="absolute -left-20 top-0 size-56 rounded-full bg-emerald-400/25 blur-[60px]" />
          <div className="absolute right-8 top-[-48px] size-56 rounded-full bg-emerald-100/30 blur-[64px]" />
        </div>

        <div className="px-7 py-9 sm:px-12 sm:py-11 lg:px-16">

          {/* !!! CLOSING CTA !!! */}

          <h2
            className ="max-w-2xl text-pretty font-normal text-3xl text-white sm:text-4xl lg:text-5xl"
            style     ={{ letterSpacing: '-1.5px', lineHeight: 0.98 }}
          >
            <span className="block">{cta.line1}</span>
            <span className="block">{cta.line2}</span>
          </h2>

          <div className="mt-8">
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

          {/* !!! FOOTER ROW — LINK COLUMNS + SOCIAL CHIPS !!! */}

          <div className="mt-12 flex flex-col gap-10 sm:mt-16 sm:flex-row sm:items-start sm:justify-between">

            <div className="grid grid-cols-3 gap-8 sm:gap-12">
              {columns.map(col => (
                <div key={col.heading}>
                  <div
                    className ="font-semibold text-[13px] text-white"
                    style     ={{ letterSpacing: '-0.2px' }}
                  >
                    {col.heading}
                  </div>
                  <ul className="mt-4 flex flex-col gap-3">
                    {col.links.map(link => (
                      <li key={link.label}>
                        <Link
                          href      ={link.href}
                          className ="text-[13px] text-white/60 transition-colors hover:text-white"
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
            <div className="text-[12.5px] text-white/50">
              {copyright}
            </div>
            <div className="flex flex-wrap justify-center gap-x-6 gap-y-2 text-[12.5px]">
              {legal_links.map(link => (
                <Link
                  key       ={link.label}
                  href      ={link.href}
                  className ="text-white/50 transition-colors hover:text-white"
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
