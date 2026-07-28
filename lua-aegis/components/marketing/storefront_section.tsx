'use client'

import { motion }                          from 'motion/react'
import { useEffect, useRef, useState }      from 'react'
import dynamic                             from 'next/dynamic'
import { MARKETING_STOREFRONT }            from '@/lib/marketing_content'

// - section 4.6 — "sell your scripts" pitch. layout is the Users section ("Know your audience") one   - \\
// -  for one: the frame bleeds past the container on every side and the headline sits ON it, mirrored  - \\
// -  to the top-right. only difference is the corner dissolve: the Users canvas is a flat PNG so it    - \\
// -  can carry a maskImage, while this frame holds a LIVE deck whose modal would get clipped by one —  - \\
// -  so the same gradient is painted as an OVERLAY layer instead.                                      - \\

const __viewport      = { once: true, amount: 0.1 } as const
const __ease_out_expo : [number, number, number, number] = [0.16, 1, 0.3, 1]

const __line_variants = {
  hidden  : { opacity: 0, y: 24, filter: 'blur(8px)' },
  visible : { opacity: 1, y: 0,  filter: 'blur(0px)' },
}

// - headline backdrop. it is a child of the headline block, NOT a corner-anchored overlay, so its   - \\
// -  box is the text's own box and it re-fits itself at every breakpoint instead of being tuned per  - \\
// -  screen. the wrapper is inflated well past the copy (see the class list) purely to give the      - \\
// -  gradient room to reach zero — the ellipse is centred, not cornered.                              - \\
// - the plateau runs to 44% because that is where the text edge lands once the box is inflated; the - \\
// -  five stops after it are the whole point, since a short ramp reads as a stamped patch with a     - \\
// -  visible rim while a long one dissolves.                                                          - \\
const __text_backdrop = 'radial-gradient(ellipse 50% 50% at 50% 50%, #000 0%, #000 44%, rgba(0,0,0,0.82) 58%, rgba(0,0,0,0.52) 71%, rgba(0,0,0,0.25) 83%, rgba(0,0,0,0.08) 93%, transparent 100%)'

// - client-only + lazy: the deck pulls in HeroUI inputs + the painting, kept off the initial landing - \\
// -  bundle until the section is near view. a same-aspect spacer holds the layout till then.          - \\
const StorefrontPreview = dynamic(() => import('@/components/marketing/storefront_preview'), {
  ssr    : false,
  loading: () => <div className="w-full aspect-[1480/1227]" />,
})

/**
 * @description landing-page section 4.6 — storefront pitch: a headline above a live, auto-cycling deck
 *   of the buyer checkout and the owner's product modal. lazy-mounts the deck once it nears the viewport.
 * @returns {JSX.Element}
 */
export function MarketingStorefrontSection() {

  const { headline_line1, headline_line2, subhead } = MARKETING_STOREFRONT

  const __preview_ref                          = useRef<HTMLDivElement>(null)
  const [__mount_preview, __set_mount_preview] = useState(false)

  // - mount the heavy deck once its frame nears the viewport; one-shot, disconnect after. - \\
  useEffect(() => {

    const __node = __preview_ref.current
    if (!__node) return
    if (typeof IntersectionObserver === 'undefined') { __set_mount_preview(true); return }

    const __io = new IntersectionObserver(
      ([__entry]) => {
        if (__entry.isIntersecting) {
          __set_mount_preview(true)
          __io.disconnect()
        }
      },
      { rootMargin: '300px' },
    )

    __io.observe(__node)
    return () => __io.disconnect()

  }, [])

  return (
    <section id="store" className="relative isolate overflow-hidden pt-20 pb-32 sm:pt-28 sm:pb-44 lg:pt-36 lg:pb-56">

      <div className="mx-auto max-w-5xl px-6">

        <div className="relative">

          {/* - live cycling deck — BEHIND the headline, and deliberately WIDER than the container so it - */}
          {/* -  bleeds out on both sides exactly like the Users canvas. no mask / no clip on this        - */}
          {/* -  wrapper: a mask here would cut the modal off.                                           - */}
          <motion.div
            ref         ={__preview_ref}
            initial     ={{ opacity: 0, scale: 0.94, y: 60 }}
            whileInView ={{ opacity: 1, scale: 1,    y: 0  }}
            viewport    ={__viewport}
            transition  ={{
              opacity : { duration: 0.7,  ease: __ease_out_expo },
              scale   : { type: 'spring', stiffness: 90, damping: 18, mass: 0.9 },
              y       : { type: 'spring', stiffness: 60, damping: 18, mass: 0.9 },
            }}
            className   ="w-[calc(100%_+_3rem)] -ml-2 -mr-10 -mt-10 will-change-transform sm:w-[calc(100%_+_4rem)] sm:-ml-2 sm:-mr-14 sm:-mt-14 lg:w-[calc(100%_+_6rem)] lg:-ml-4 lg:-mr-20 lg:-mt-20"
          >
            {__mount_preview ? <StorefrontPreview /> : <div className="w-full aspect-[1480/1227]" />}
          </motion.div>

          {/* !!! HEADLINE — top-left, above the deck + its corner-fade backdrop. !!! */}
          <div className="absolute left-0 top-0 z-20 max-w-xs -translate-x-2 translate-y-[-28%] pt-4 pl-2 text-left sm:max-w-md sm:-translate-x-4 sm:translate-y-[-32%] sm:pt-6 md:max-w-lg lg:-translate-x-6 lg:pt-8">

            {/* - backdrop, sized BY this block. -z-10 keeps it under the copy but still inside the   - */}
            {/* -  z-20 context, so it stays above the deck. the halves/percentages are the inflation  - */}
            {/* -  the gradient needs to fade out; they are not padding.                                - */}
            <div
              aria-hidden
              className="pointer-events-none absolute -left-1/2 -right-1/2 -top-[65%] -bottom-[40%] -z-10"
              style    ={{ background: __text_backdrop }}
            />

            <motion.h2
              initial     ="hidden"
              whileInView ="visible"
              viewport    ={__viewport}
              transition  ={{ delayChildren: 0.25, staggerChildren: 0.1 }}
              className   ="font-normal text-3xl text-white sm:text-4xl md:text-5xl [text-shadow:0_2px_30px_rgba(0,0,0,0.95)]"
              style       ={{ letterSpacing: '-1.2px', lineHeight: 1.05 }}
            >
              <motion.span variants={__line_variants} transition={{ duration: 0.7, ease: __ease_out_expo }} className="block">
                {headline_line1}
              </motion.span>
              <motion.span variants={__line_variants} transition={{ duration: 0.7, ease: __ease_out_expo }} className="block">
                {headline_line2}
              </motion.span>
            </motion.h2>

            <motion.p
              initial     ={{ opacity: 0, y: 16 }}
              whileInView ={{ opacity: 1, y: 0  }}
              viewport    ={__viewport}
              transition  ={{ delay: 0.55, duration: 0.6, ease: __ease_out_expo }}
              className   ="mt-3 mr-auto max-w-md text-pretty text-[13.5px] leading-[1.55] text-white/65 sm:mt-4 sm:text-[15px] [text-shadow:0_1px_16px_rgba(0,0,0,0.95)]"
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
