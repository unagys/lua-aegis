'use client'

import { motion }                from 'motion/react'
import { MARKETING_MANAGEMENT }  from '@/lib/marketing_content'
import { public_asset_url }      from '@/lib/public_asset_url'

// - section 3 — "manage every script from one screen" pitch. composition mirrors section 2:    - \\
// -   - preview (wowtiah.svg) is a single SVG composite that bakes the projects dashboard + the   - \\
// -     rotated Manage / Overview modals into one vector. no per-element layering on this side.    - \\
// -   - radial mask fades the canvas's top-right corner so the text overlay reads cleanly over the - \\
// -     pure-black page bg instead of the dashboard's own stat cards behind it.                    - \\
// -   - text overlay (headline + subhead) anchored at canvas top-right, sticks slightly out.        - \\
// - scroll animation: image enters with spring scale + blur reveal; headline lines stagger in       - \\
// - individually, subhead trails. mirrors section 2's animation language.                            - \\

const __viewport      = { once: true, amount: 0.1 } as const
const __ease_out_expo : [number, number, number, number] = [0.16, 1, 0.3, 1]

const __line_variants = {
  hidden  : { opacity: 0, y: 24, filter: 'blur(8px)' },
  visible : { opacity: 1, y: 0,  filter: 'blur(0px)' },
}

// - radial mask that knocks out the canvas's top-right region so the text overlay sits on the      - \\
// -  page bg instead of dashboard pixels. ellipse anchored at (100%, 0%); a wide fully-transparent   - \\
// -  zone (~45% of the ellipse radius) gives the text plenty of clean black space, then a soft       - \\
// -  fade out to opaque past ~90%. -webkit-mask-image alias for safari.                                - \\
const __canvas_mask = 'radial-gradient(ellipse 80% 70% at 100% 0%, transparent 45%, rgba(0,0,0,0.3) 70%, black 95%)'

/**
 * @description landing-page section 3 — script management dashboard with overlapping text
 * @returns {JSX.Element}
 */
export function MarketingManagementSection() {

  const { preview, headline_line1, headline_line2, subhead } = MARKETING_MANAGEMENT

  return (
    <section className="relative isolate overflow-hidden pt-24 pb-32 sm:pt-32 sm:pb-44 lg:pt-40 lg:pb-56">

      <div className="mx-auto max-w-5xl px-6">

        {/* !!! CANVAS + OVERLAY TEXT !!! */}

        <div className="relative">

          {/* - canvas (wowtiah.svg) — projects dashboard + rotated floating modals baked in. mask   - */}
          {/* -  fades the top-right corner so the text overlay reads over pure-black bg.              - */}
          {/* -  scroll animation: spring scale + blur + y so the panel "lands" rather than fades.     - */}
          <motion.img
            src         ={public_asset_url(preview.src)}
            alt         ={preview.alt}
            width       ={preview.width}
            height      ={preview.height}
            loading     ="eager"
            decoding    ="async"
            initial     ={{ opacity: 0, scale: 0.94, y: 60, filter: 'blur(14px)' }}
            whileInView ={{ opacity: 1, scale: 1,    y: 0,  filter: 'blur(0px)' }}
            viewport    ={__viewport}
            transition  ={{
              opacity : { duration: 0.7,  ease: __ease_out_expo },
              scale   : { type: 'spring', stiffness: 90, damping: 18, mass: 0.9 },
              y       : { type: 'spring', stiffness: 60, damping: 18, mass: 0.9 },
              filter  : { duration: 0.85, ease: __ease_out_expo },
            }}
            style       ={{ WebkitMaskImage: __canvas_mask, maskImage: __canvas_mask }}
            className   ="block h-auto w-[calc(100%_+_14rem)] -ml-2 -mr-54 -mt-10 sm:w-[calc(100%_+_18rem)] sm:-ml-2 sm:-mr-70 sm:-mt-14 lg:w-[calc(100%_+_28rem)] lg:-ml-4 lg:-mr-108 lg:-mt-20"
          />

          {/* - text overlay — top-right of canvas, sticks slightly out. outer div owns the static    - */}
          {/* -  positioning + translate; inner motion.h2 + motion.p run the staggered scroll anim.    - */}
          <div className="absolute right-0 top-0 z-20 max-w-xs translate-x-2 translate-y-[-28%] pt-4 pr-2 text-right sm:max-w-md sm:translate-x-4 sm:translate-y-[-32%] sm:pt-6 md:max-w-lg lg:translate-x-6 lg:pt-8">

            <motion.h2
              initial     ="hidden"
              whileInView ="visible"
              viewport    ={__viewport}
              transition  ={{ delayChildren: 0.25, staggerChildren: 0.1 }}
              className   ="font-normal text-3xl text-white sm:text-4xl md:text-5xl"
              style       ={{ letterSpacing: '-1.2px', lineHeight: 1.05 }}
            >
              <motion.span
                variants    ={__line_variants}
                transition  ={{ duration: 0.7, ease: __ease_out_expo }}
                className   ="block"
              >
                {headline_line1}
              </motion.span>
              <motion.span
                variants    ={__line_variants}
                transition  ={{ duration: 0.7, ease: __ease_out_expo }}
                className   ="block"
              >
                {headline_line2}
              </motion.span>
            </motion.h2>

            <motion.p
              initial     ={{ opacity: 0, y: 16, filter: 'blur(6px)' }}
              whileInView ={{ opacity: 1, y: 0,  filter: 'blur(0px)' }}
              viewport    ={__viewport}
              transition  ={{ delay: 0.55, duration: 0.6, ease: __ease_out_expo }}
              className   ="mt-3 ml-auto max-w-md text-pretty text-[13.5px] leading-[1.55] text-white/65 sm:mt-4 sm:text-[15px]"
              style       ={{ letterSpacing: '-0.3px' }}
            >
              {subhead}
            </motion.p>

          </div>

        </div>

      </div>

    </section>
  )

}
