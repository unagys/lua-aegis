'use client'

import { motion }                          from 'motion/react'
import { useEffect, useRef, useState }      from 'react'
import dynamic                             from 'next/dynamic'
import { MARKETING_AD_REWARD }             from '@/lib/marketing_content'

// - section 4.5 — "monetize your scripts" pitch. a LIVE deck of two surfaces: the ad-reward page      - \\
// -  (which cycles its own states) + the Edit Reward access modal. the headline overlays the top-right; - \\
// -  its backdrop dissolves the deck's top-right CORNER to black (same look as Users/Management), but    - \\
// -  as an OVERLAY layer — NEVER a maskImage on the deck — so the modal is never clipped or faded.       - \\

const __viewport      = { once: true, amount: 0.1 } as const
const __ease_out_expo : [number, number, number, number] = [0.16, 1, 0.3, 1]

const __line_variants = {
  hidden  : { opacity: 0, y: 24, filter: 'blur(8px)' },
  visible : { opacity: 1, y: 0,  filter: 'blur(0px)' },
}

// - headline backdrop: the SAME corner-fade-to-black the Users/Management sections get by MASKING their - \\
// -  preview image — but here it's an opaque-black OVERLAY laid over the deck's top-right (where the text - \\
// -  sits), fading out above the modal body (~38% down). reproduces the look without clipping the deck.   - \\
const __corner_fade = 'radial-gradient(ellipse 92% 44% at 100% 0%, #000 0%, #000 42%, rgba(0,0,0,0.68) 64%, rgba(0,0,0,0.3) 84%, transparent 98%)'

// - client-only + lazy: the deck pulls in the HeroUI Table + the painting, kept off the initial - \\
// -  landing bundle until the section is near view. a same-aspect spacer holds the layout till then. - \\
const AdRewardPreview = dynamic(() => import('@/components/marketing/ad_reward_preview'), {
  ssr    : false,
  loading: () => <div className="w-full aspect-[1480/856]" />,
})

/**
 * @description landing-page section 4.5 — ad-reward monetisation pitch: a headline above a live,
 *   auto-cycling deck of the three reward surfaces. lazy-mounts the deck once it nears the viewport.
 * @returns {JSX.Element}
 */
export function MarketingAdRewardSection() {

  const { headline_line1, headline_line2, subhead } = MARKETING_AD_REWARD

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
    <section className="relative isolate pt-24 pb-32 sm:pt-32 sm:pb-44 lg:pt-40 lg:pb-56">

      <div className="mx-auto max-w-5xl px-6">

        <div className="relative">

          {/* !!! LIVE CYCLING DECK — BEHIND the headline. NO mask / NO overflow clip on this wrapper —      !!! */}
          {/* !!! the headline stays readable via its own text drop-shadow, so NOTHING in the deck is clipped. !!! */}
          {/* !!! scroll reveal: spring scale + blur lift, one-shot — matches the Users/Management sections.    !!! */}
          <motion.div
            ref         ={__preview_ref}
            initial     ={{ opacity: 0, scale: 0.94, y: 60, filter: 'blur(14px)' }}
            whileInView ={{ opacity: 1, scale: 1,    y: 0,  filter: 'blur(0px)' }}
            viewport    ={__viewport}
            transition  ={{
              opacity : { duration: 0.7,  ease: __ease_out_expo },
              scale   : { type: 'spring', stiffness: 90, damping: 18, mass: 0.9 },
              y       : { type: 'spring', stiffness: 60, damping: 18, mass: 0.9 },
              filter  : { duration: 0.85, ease: __ease_out_expo },
            }}
            className   ="-mt-2 will-change-transform sm:-mt-4 lg:-mt-6"
          >
            {__mount_preview ? <AdRewardPreview /> : <div className="w-full aspect-[1480/856]" />}
          </motion.div>

          {/* !!! BACKDROP — dissolves the deck's top-right CORNER to black behind the headline (the same   !!! */}
          {/* !!! look Users/Management get from masking their image), but as an OVERLAY over the deck. z-10: !!! */}
          {/* !!! above the deck, below the headline. fades out (~38% down) before the modal body.           !!! */}
          <div
            aria-hidden
            className="pointer-events-none absolute -top-28 inset-x-0 bottom-0 z-10"
            style    ={{ background: __corner_fade }}
          />

          {/* !!! HEADLINE — top-right, above the deck + its corner-fade backdrop. !!! */}
          <div className="absolute right-0 top-0 z-20 max-w-lg -translate-y-[24%] pt-2 text-right sm:-translate-y-[28%] sm:pt-4 lg:-translate-y-[34%] lg:pt-6">

            <motion.h2
              initial     ="hidden"
              whileInView ="visible"
              viewport    ={__viewport}
              transition  ={{ delayChildren: 0.1, staggerChildren: 0.1 }}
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
              initial     ={{ opacity: 0, y: 16, filter: 'blur(6px)' }}
              whileInView ={{ opacity: 1, y: 0,  filter: 'blur(0px)' }}
              viewport    ={__viewport}
              transition  ={{ delay: 0.4, duration: 0.6, ease: __ease_out_expo }}
              className   ="mt-3 ml-auto max-w-md text-pretty text-[13.5px] leading-[1.55] text-white/65 sm:mt-4 sm:text-[15px] [text-shadow:0_1px_16px_rgba(0,0,0,0.95)]"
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
