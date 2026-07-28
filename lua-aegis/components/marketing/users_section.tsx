'use client'

import { motion }            from 'motion/react'
import Image                 from 'next/image'
import { MARKETING_USERS }   from '@/lib/marketing_content'
import { public_asset_url }  from '@/lib/public_asset_url'

// - section 4 — "moderate every user from one panel" pitch. mirror of section 3:                - \\
// -   - preview (section3.png) is a single PNG composite that bakes the users list + the three   - \\
// -     floating profile/manage/sessions modals into one image.                                    - \\
// -   - radial mask fades the canvas's top-LEFT corner (opposite of section 3) so the text         - \\
// -     overlay reads cleanly over pure-black page bg.                                              - \\
// -   - text overlay (headline + subhead) anchored at canvas top-LEFT, sticks slightly out left.    - \\
// - scroll animation: spring scale + lift on canvas; staggered headline lines + subhead.      - \\

const __viewport      = { once: true, amount: 0.1 } as const
const __ease_out_expo : [number, number, number, number] = [0.16, 1, 0.3, 1]

const __line_variants = {
  hidden  : { opacity: 0, y: 24, filter: 'blur(8px)' },
  visible : { opacity: 1, y: 0,  filter: 'blur(0px)' },
}

// - radial mask anchored at (0%, 0%) — knocks out the canvas's top-left so the headline reads on  - \\
// -  the page bg instead of the dashboard's own header. ellipse semi-axes + transparent zone match  - \\
// -  section 3's mask so the two surfaces feel like a paired set.                                    - \\
const __canvas_mask = 'radial-gradient(ellipse 80% 70% at 0% 0%, transparent 45%, rgba(0,0,0,0.3) 70%, black 95%)'

// - the canvas ships as a ~2100px png. served raw it costs >1 MB for a slot that never exceeds    - \\
// -  ~1100 css px, so it goes through next/image: avif at a width the layout actually uses. motion - \\
// -  lives on the wrapper because next/image owns its own element.                                  - \\
const __canvas_sizes = '(min-width: 1024px) 1120px, 100vw'

/**
 * @description landing-page section 4 — user moderation panel with overlapping text
 * @returns {JSX.Element}
 */
export function MarketingUsersSection() {

  const { preview, headline_line1, headline_line2, subhead } = MARKETING_USERS

  return (
    <section className="relative isolate overflow-hidden pt-20 pb-32 sm:pt-28 sm:pb-44 lg:pt-36 lg:pb-56">

      <div className="mx-auto max-w-5xl px-6">

        {/* !!! CANVAS + OVERLAY TEXT !!! */}

        <div className="relative">

          {/* - canvas (section3.png) — users dashboard + three floating profile / manage / sessions  - */}
          {/* -  modals baked in. mask fades the top-left corner so the text overlay reads on bg.       - */}
          {/* -  scroll animation: spring scale + blur + y so the panel "lands" rather than fades.       - */}
          <motion.div
            initial     ={{ opacity: 0, scale: 0.94, y: 60 }}
            whileInView ={{ opacity: 1, scale: 1,    y: 0  }}
            viewport    ={__viewport}
            transition  ={{
              opacity : { duration: 0.7,  ease: __ease_out_expo },
              scale   : { type: 'spring', stiffness: 90, damping: 18, mass: 0.9 },
              y       : { type: 'spring', stiffness: 60, damping: 18, mass: 0.9 },
            }}
            style       ={{ WebkitMaskImage: __canvas_mask, maskImage: __canvas_mask }}
            className   ="w-[calc(100%_+_3rem)] -ml-2 -mr-10 -mt-10 sm:w-[calc(100%_+_4rem)] sm:-ml-2 sm:-mr-14 sm:-mt-14 lg:w-[calc(100%_+_6rem)] lg:-ml-4 lg:-mr-20 lg:-mt-20"
          >
            <Image
              src       ={public_asset_url(preview.src)}
              alt       ={preview.alt}
              width     ={preview.width}
              height    ={preview.height}
              sizes     ={__canvas_sizes}
              priority
              className ="block h-auto w-full"
            />
          </motion.div>

          {/* - text overlay — top-LEFT of canvas, sticks slightly out left. outer div owns the static - */}
          {/* -  positioning + translate; inner motion.h2 + motion.p run the staggered scroll anim.    - */}
          <div className="absolute left-0 top-0 z-20 max-w-xs -translate-x-2 translate-y-[-28%] pt-4 pl-2 text-left sm:max-w-md sm:-translate-x-4 sm:translate-y-[-32%] sm:pt-6 md:max-w-lg lg:-translate-x-6 lg:pt-8">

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
              initial     ={{ opacity: 0, y: 16 }}
              whileInView ={{ opacity: 1, y: 0  }}
              viewport    ={__viewport}
              transition  ={{ delay: 0.55, duration: 0.6, ease: __ease_out_expo }}
              className   ="mt-3 mr-auto max-w-md text-pretty text-[13.5px] leading-[1.55] text-white/65 sm:mt-4 sm:text-[15px]"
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
