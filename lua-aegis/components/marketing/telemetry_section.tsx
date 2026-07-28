'use client'

import { motion }                  from 'motion/react'
import Image                       from 'next/image'
import { MARKETING_TELEMETRY }     from '@/lib/marketing_content'
import { public_asset_url }        from '@/lib/public_asset_url'

// - section 2 — "compose the kick" pitch. composition: preview1.png is the visual canvas (no glass - \\
// - frame, no bezel — bare image with rounded corners). headline + subhead live as an absolute        - \\
// - overlay anchored at the image's bottom-left, with deliberate overflow downward + leftward so the   - \\
// - copy reads as a tag pinned to the canvas rather than a centered section header.                    - \\
// - scroll animation: image enters with spring scale + lift; headline lines stagger in with     - \\
// - their own blur+slide; subhead trails. all triggered when 10% of the section is in viewport.         - \\

const __viewport      = { once: true, amount: 0.1 } as const
const __ease_out_expo : [number, number, number, number] = [0.16, 1, 0.3, 1]

// - shared variants for staggered headline lines: each line emerges from below with a blur+fade.   - \\
const __line_variants = {
  hidden  : { opacity: 0, y: 28, filter: 'blur(10px)' },
  visible : { opacity: 1, y: 0,  filter: 'blur(0px)'  },
}

// - canvas is a ~1200px png served into a slot that never exceeds the 5xl container, so it goes  - \\
// -  through next/image for avif. motion sits on the wrapper because next/image owns its element.  - \\
const __canvas_sizes = '(min-width: 1024px) 1024px, 100vw'

/**
 * @description landing-page section 2 — custom kick messages, with text overlapping image
 * @returns {JSX.Element}
 */
export function MarketingTelemetrySection() {

  const { preview, headline_line1, headline_line2, subhead } = MARKETING_TELEMETRY

  return (
    <section id="features" className="relative isolate overflow-hidden pt-20 pb-32 sm:pt-28 sm:pb-44 lg:pt-36 lg:pb-56">

      <div className="mx-auto max-w-5xl px-6 sm:px-8 lg:px-10">

        {/* !!! IMAGE + OVERLAY TEXT !!! */}

        <div className="relative">

          {/* - canvas — enters with spring scale + lift so it feels like the panel "lands"     - */}
          {/* -  rather than just fading in. shadow stays static, framed by the entrance animation.     - */}
          <motion.div
            initial     ={{ opacity: 0, scale: 0.94, y: 60 }}
            whileInView ={{ opacity: 1, scale: 1,    y: 0  }}
            viewport    ={__viewport}
            transition  ={{
              opacity : { duration: 0.7,  ease: __ease_out_expo },
              scale   : { type: 'spring', stiffness: 90, damping: 18, mass: 0.9 },
              y       : { type: 'spring', stiffness: 60, damping: 18, mass: 0.9 },
            }}
            className   ="w-full overflow-hidden rounded-2xl shadow-[0_30px_70px_-20px_rgba(0,0,0,0.55)] sm:rounded-3xl"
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

          {/* - headline + subhead pinned at bottom-left of the image, with a downward + leftward     - */}
          {/* -  overflow so the block reads as a tag clipped onto the canvas. translate puts ~40% of  - */}
          {/* -  the text outside the image bottom edge — section's pb-* leaves room.                   - */}
          {/* -  outer div owns the absolute positioning + static translate; inner motion.h2 + motion.p  - */}
          {/* -  handle the staggered scroll animation so motion's transform doesn't fight the static.    - */}
          <div className="absolute bottom-0 left-0 max-w-md translate-y-[55%] -translate-x-2 sm:max-w-xl sm:-translate-x-4 lg:-translate-x-6">

            {/* - h2 acts as the variant orchestrator: delayChildren waits for the canvas to settle, - */}
            {/* -  staggerChildren cascades each line in 100ms apart.                                  - */}
            <motion.h2
              initial     ="hidden"
              whileInView ="visible"
              viewport    ={__viewport}
              transition  ={{ delayChildren: 0.25, staggerChildren: 0.1 }}
              className   ="font-normal text-4xl text-white sm:text-5xl md:text-6xl"
              style       ={{ letterSpacing: '-1.5px', lineHeight: 1.05, textShadow: '0 2px 16px rgba(0,0,0,0.6)' }}
            >
              <motion.span
                variants    ={__line_variants}
                transition  ={{ duration: 0.75, ease: __ease_out_expo }}
                className   ="block"
              >
                {headline_line1}
              </motion.span>
              <motion.span
                variants    ={__line_variants}
                transition  ={{ duration: 0.75, ease: __ease_out_expo }}
                className   ="block"
              >
                {headline_line2}
              </motion.span>
            </motion.h2>

            <motion.p
              initial     ={{ opacity: 0, y: 18 }}
              whileInView ={{ opacity: 1, y: 0  }}
              viewport    ={__viewport}
              transition  ={{ delay: 0.55, duration: 0.65, ease: __ease_out_expo }}
              className   ="mt-3 max-w-md text-pretty text-[13.5px] leading-[1.55] text-white/65 sm:mt-4 sm:max-w-lg sm:text-[15px]"
              style       ={{ letterSpacing: '-0.3px', textShadow: '0 1px 8px rgba(0,0,0,0.6)' }}
            >
              {subhead}
            </motion.p>

          </div>

        </div>

      </div>

    </section>
  )

}
