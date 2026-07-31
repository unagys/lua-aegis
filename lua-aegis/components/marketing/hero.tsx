'use client'

import Link                            from 'next/link'
import Image                           from 'next/image'
import { motion }                      from 'motion/react'
import { useEffect, useRef, useState } from 'react'
import { ArrowRight }                  from '@solar-icons/react'
import { MARKETING_HERO }              from '@/lib/marketing_content'
import { MarketingHeroBackground }     from '@/components/marketing/hero_background'
import { public_asset_url }            from '@/lib/public_asset_url'
import dynamic                         from 'next/dynamic'

// - hero, cinematic & dramatic edition.                                                            - \\
// -   - headline drops in word-by-word with 3D pitch (rotateX) + heavy blur dissolve.                - \\
// -   - brand "Lua Aegis" gets its own emerald scale-up + glow flash so it lands like a logo stamp.   - \\
// -   - dashboard preview rises from far below with a slight tilt, then settles via spring.  - \\
// -   - ambient emerald glow above the section breathes on a 6s loop for a "live" feel.                - \\
// -   - wave divider draws, then a shimmer pulse runs along the curve after the draw completes.        - \\

// - apple-style ease-out curves. extended variant has a heavier head + longer tail for the cinematic - \\
// -  drops; standard variant matches the rest of the marketing pages.                                  - \\
const __ease_smooth   : [number, number, number, number] = [0.22, 1, 0.36, 1]
const __ease_cinematic: [number, number, number, number] = [0.16, 1, 0.3,  1]

// - frame chrome for the preview: a static depth shadow with a faint emerald halo (replaces the - \\
// -  removed animated border-beam — no perpetual GPU work). the outer ring lives on its own      - \\
// -  masked layer below so it can fade earlier than the card content.                             - \\
const __preview_frame_cls = 'relative mx-auto max-w-5xl rounded-2xl shadow-[0_24px_70px_-24px_rgba(0,0,0,0.6),0_0_60px_-28px_rgba(16,185,129,0.22)] sm:rounded-[32px]'

// - the card content fades into the wave divider; the strokes ride a steeper mask so no hairline - \\
// -  outline survives inside that gradient tail.                                                   - \\
const __preview_content_mask = 'linear-gradient(to bottom, black 0%, black 62%, rgba(0,0,0,0.15) 74%, transparent 82%)'
const __preview_stroke_mask  = 'linear-gradient(to bottom, black 0%, black 38%, rgba(0,0,0,0.3) 52%, transparent 62%)'

// - word-level reveal. each word ships with a 3D pitch from above + heavy blur so the headline reads - \\
// -  as a row of cards landing into place rather than a flat fade.                                     - \\
const __word_variants = {
  hidden  : { opacity: 0, y: 44, filter: 'blur(14px)', rotateX: 32 },
  visible : { opacity: 1, y: 0,  filter: 'blur(0px)',  rotateX: 0  },
}

const __fade_up = {
  hidden  : { opacity: 0, y: 22, filter: 'blur(6px)' },
  visible : { opacity: 1, y: 0,  filter: 'blur(0px)' },
}

// - splits a string into word tokens, dropping empties so multi-spaces don't render ghost spans. - \\
function __split_words(text: string): string[] {

  return text.split(' ').filter(Boolean)

}

// - poster is the above-the-fold lcp candidate, so it goes through next/image with priority: avif  - \\
// -  at the frame width instead of a raw 1920px jpeg.                                                - \\
const __poster_sizes = '(min-width: 1024px) 1024px, 100vw'

// - poster placeholder shown before the interactive dashboard preview mounts (and while its chunk - \\
// -  loads). same aspect as the preview so the frame doesn't reflow on swap.                        - \\
function PreviewPoster() {

  return (
    <Image
      src       ={public_asset_url('/assets/content/preview_poster.jpg')}
      alt       ="Lua Aegis dashboard preview"
      width     ={1920}
      height    ={1174}
      sizes     ={__poster_sizes}
      priority
      className ="block w-full aspect-[1920/1174] object-cover object-top"
    />
  )

}

// - the real dashboard UI (shell + overview) with curated mock data. client-only (ssr:false) + lazy - \\
// -  so the chart engine + globe.json stay out of the initial landing bundle.                         - \\
const DashboardPreview = dynamic(() => import('@/components/marketing/dashboard_preview'), {
  ssr    : false,
  loading: () => <PreviewPoster />,
})

/**
 * @description landing-page hero with cinematic entrance + lazy dashboard preview
 * @returns {JSX.Element}
 */
export function MarketingHero() {

  const __preview_ref = useRef<HTMLDivElement>(null)

  // - heavy interactive preview (chart engine + globe.json) mounts only once its frame nears the    - \\
  // -  viewport, so first paint stays on the lightweight poster and the landing's initial JS is small. - \\
  const [__mount_preview, __set_mount_preview] = useState(false)

  // - mount the interactive preview once its frame nears the viewport (it's above the fold, so this - \\
  // -  fires right after first paint on desktop). keeps the chart engine + globe.json off the critical - \\
  // -  path; the poster holds the space until then. one-shot: disconnect after mounting.               - \\
  useEffect(() => {

    const __node = __preview_ref.current
    if (!__node) return
    if (typeof IntersectionObserver === 'undefined') { __set_mount_preview(true); return }

    // - the preview frame is above the fold, so the observer fires while the poster is still the - \\
    // -  LCP candidate. deferring the mount to idle keeps the heavy chunk from competing with the  - \\
    // -  poster for bandwidth; the poster already holds the exact frame size, so nothing reflows.  - \\
    let __idle_handle = 0
    const __schedule_mount = () => {

      const __idle = (window as Window & { requestIdleCallback?: typeof requestIdleCallback }).requestIdleCallback
      // - safari has no requestIdleCallback — a macrotask is close enough to yield past the LCP paint. - \\
      __idle_handle = __idle
        ? __idle(() => __set_mount_preview(true), { timeout: 1200 })
        : window.setTimeout(() => __set_mount_preview(true), 200)

    }

    const __io = new IntersectionObserver(
      ([__entry]) => {
        if (__entry.isIntersecting) {
          __schedule_mount()
          __io.disconnect()
        }
      },
      { rootMargin: '200px' },
    )

    __io.observe(__node)

    return () => {

      __io.disconnect()
      if (!__idle_handle) return

      const __cancel_idle = (window as Window & { cancelIdleCallback?: typeof cancelIdleCallback }).cancelIdleCallback
      if (__cancel_idle) __cancel_idle(__idle_handle)
      else               window.clearTimeout(__idle_handle)

    }

  }, [])

  const __headline_words = __split_words(MARKETING_HERO.headline.line1)

  // - masked preview card: liquid-glass ring + the real dashboard UI, faded at the bottom so it - \\
  // -  reads as severed by the wave divider. holds the poster first, then swaps in the real preview - \\
  // -  once it lazily mounts.                                                                          - \\
  const __preview_card = (
    <div ref={__preview_ref} className="relative">

      <div
        className ="relative overflow-hidden rounded-2xl bg-[#0a0a0c] p-2 sm:rounded-[32px] sm:p-4"
        style     ={{
          WebkitMaskImage: __preview_content_mask,
          maskImage      : __preview_content_mask,
        }}
      >
        <div className="relative block w-full overflow-hidden rounded-xl bg-[#0a0a0c] sm:rounded-[26px]">
          {__mount_preview ? <DashboardPreview /> : <PreviewPoster />}
        </div>
      </div>

      {/* - stroke layer only: hairline border + liquid-glass ring, gone before the content fade. - */}
      <div
        aria-hidden ="true"
        className   ="liquid-glass-border pointer-events-none absolute inset-0 rounded-2xl border border-white/[0.08] sm:rounded-[32px]"
        style       ={{
          WebkitMaskImage: __preview_stroke_mask,
          maskImage      : __preview_stroke_mask,
        }}
      />

    </div>
  )

  return (
    <section
      className ="relative isolate overflow-hidden pt-16 pb-16 sm:pt-24 sm:pb-24 lg:pb-32"
      style     ={{ perspective: 1400 }}
    >

      {/* - black top → green halftone dot-glow rising from the bottom + bottom-edge progressive blur. - */}
      <MarketingHeroBackground />

      <motion.div
        initial    ="hidden"
        animate    ="visible"
        transition ={{ delayChildren: 0.15, staggerChildren: 0.18 }}
        className  ="mx-auto max-w-5xl px-6"
      >
        <div className="sm:mx-auto lg:mr-auto">

          {/* - headline. line1 is split into per-word motion spans (3D pitch + heavy blur dissolve)    - */}
          {/* -  for a cinematic stamp-in. brand "Lua Aegis" lands as a single emerald block with its own  - */}
          {/* -  scale + drop-shadow flash so it reads as the title card.                                   - */}
          <motion.h1
            variants   ={{
              hidden  : { opacity: 1 },
              visible : { opacity: 1, transition: { staggerChildren: 0.085, delayChildren: 0.05 } },
            }}
            className  ="mt-6 max-w-xl font-normal text-5xl text-white sm:mt-8 sm:text-6xl md:text-7xl lg:mt-16"
            style      ={{ letterSpacing: '-2px', lineHeight: 0.95, perspective: 800 }}
          >
            {__headline_words.map((word, i) => (
              <motion.span
                key        ={`${word}-${i}`}
                variants   ={__word_variants}
                transition ={{ duration: 1.05, ease: __ease_cinematic }}
                className  ="inline-block will-change-transform"
                style      ={{ transformOrigin: '50% 100%', marginRight: '0.25em' }}
              >
                {word}
              </motion.span>
            ))}

            <motion.span
              initial    ={{ opacity: 0, y: 40, scale: 0.86, filter: 'blur(18px)' }}
              animate    ={{
                opacity      : 1,
                y            : 0,
                scale        : 1,
                filter       : 'blur(0px)',
                textShadow   : [
                  '0 0 0px rgba(52, 211, 153, 0)',
                  '0 0 32px rgba(52, 211, 153, 0.55)',
                  '0 0 12px rgba(52, 211, 153, 0.25)',
                ],
              }}
              transition ={{
                default   : { delay: 0.55, duration: 1.2, ease: __ease_cinematic },
                textShadow: { delay: 0.85, duration: 1.6, ease: 'easeOut' },
              }}
              className  ="inline-block whitespace-nowrap text-emerald-400 will-change-transform"
              style      ={{ transformOrigin: '50% 100%' }}
            >
              {MARKETING_HERO.headline.line2_brand}
            </motion.span>
          </motion.h1>

          <motion.p
            variants   ={__fade_up}
            transition ={{ duration: 1.0, ease: __ease_smooth, delay: 0.15 }}
            className  ="mt-5 max-w-2xl text-pretty text-base text-white/55 sm:mt-8 sm:text-lg"
            style      ={{ letterSpacing: '-0.5px' }}
          >
            {MARKETING_HERO.subhead}
          </motion.p>

          {/* - CTAs: white pill primary + ghost secondary. - */}
          <motion.div
            variants   ={__fade_up}
            transition ={{ duration: 0.9, ease: __ease_smooth, delay: 0.1 }}
            className  ="mt-9 flex flex-wrap items-center gap-2 sm:mt-12"
          >

            <motion.div
              className   ="rounded-full border border-white/[0.1] bg-white/[0.05] p-0.5"
              whileHover  ={{ scale: 1.04 }}
              whileTap    ={{ scale: 0.97 }}
              transition  ={{ type: 'spring', stiffness: 400, damping: 22 }}
            >
              <Link
                href      ={MARKETING_HERO.primary.href}
                className ="group inline-flex h-9 items-center gap-1.5 rounded-full bg-white px-4 text-sm font-medium text-black transition-colors hover:bg-white/90"
              >
                <span className="text-nowrap">{MARKETING_HERO.primary.label}</span>
                <ArrowRight size={13} color="currentColor" weight="Linear" className="transition-transform group-hover:translate-x-0.5" />
              </Link>
            </motion.div>

            <Link
              href      ={MARKETING_HERO.secondary.href}
              className ="inline-flex h-9 items-center gap-1.5 rounded-full px-3 text-sm font-medium text-white/85 transition-colors hover:bg-white/[0.06] hover:text-white"
            >
              <span className="text-nowrap">{MARKETING_HERO.secondary.label}</span>
            </Link>

          </motion.div>

        </div>
      </motion.div>

      {/* - emerald wave divider. paths draw in over 1.4s, then a shimmer pulse runs along the top via - */}
      {/* -  a sliding gradient mask so the curve looks like it's catching light.                         - */}
      <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 bottom-32 z-30 hidden h-20 w-full overflow-hidden sm:bottom-44 sm:block sm:h-28 lg:bottom-56">
        <svg
          viewBox             ="0 0 1440 100"
          preserveAspectRatio ="none"
          className           ="absolute inset-0 h-full w-full"
        >
          <defs>
            {/* - sliding shimmer gradient: a narrow bright band moves from x=-200 to x=1640, runs once - */}
            {/* -  after the paths finish drawing.                                                          - */}
            <linearGradient id="hero-wave-shimmer" x1="0" y1="0" x2="1" y2="0" gradientUnits="userSpaceOnUse">
              <stop offset="0%"   stopColor="#34d399" stopOpacity="0"   />
              <stop offset="45%"  stopColor="#a7f3d0" stopOpacity="0"   />
              <stop offset="50%"  stopColor="#ffffff" stopOpacity="0.9" />
              <stop offset="55%"  stopColor="#a7f3d0" stopOpacity="0"   />
              <stop offset="100%" stopColor="#34d399" stopOpacity="0"   />
              <animate
                attributeName ="x1"
                from          ="-1.4"
                to            ="1.4"
                dur           ="2.2s"
                begin         ="2s"
                fill          ="freeze"
              />
              <animate
                attributeName ="x2"
                from          ="-0.4"
                to            ="2.4"
                dur           ="2.2s"
                begin         ="2s"
                fill          ="freeze"
              />
            </linearGradient>
          </defs>

          <motion.g
            fill          ="none"
            stroke        ="rgb(16 185 129)"
            strokeLinecap ="round"
            initial       ={{ pathLength: 0, opacity: 0 }}
            animate       ={{ pathLength: 1, opacity: 1 }}
            transition    ={{ delay: 0.55, duration: 1.6, ease: __ease_cinematic }}
          >
            <path d="M0,58 C220,52 420,46 640,50 C860,54 1060,42 1260,46 C1340,48 1400,52 1440,52" strokeWidth="0.9" strokeOpacity="0.18" />
            <path d="M0,62 C240,56 440,52 660,55 C880,58 1080,48 1280,52 C1360,54 1410,57 1440,55" strokeWidth="1"   strokeOpacity="0.28" />
            <path d="M0,60 C230,54 430,48 650,52 C870,56 1070,44 1270,48 C1350,50 1405,55 1440,52" strokeWidth="1.4" strokeOpacity="0.6"  />
          </motion.g>

          {/* - shimmer overlay: same crisp top path, painted with the moving gradient. - */}
          <path
            d              ="M0,60 C230,54 430,48 650,52 C870,56 1070,44 1270,48 C1350,50 1405,55 1440,52"
            fill           ="none"
            stroke         ="url(#hero-wave-shimmer)"
            strokeWidth    ="2.4"
            strokeLinecap  ="round"
          />

          <motion.circle
            cx          ="1438"
            cy          ="52"
            r           ="2.6"
            fill        ="rgb(52 211 153)"
            fillOpacity ="0.7"
            initial     ={{ scale: 0, opacity: 0 }}
            animate     ={{
              scale  : [0, 1.4, 1],
              opacity: [0, 1, 0.85],
            }}
            transition  ={{ delay: 1.9, duration: 0.9, times: [0, 0.6, 1], ease: 'easeOut' }}
            style       ={{ transformOrigin: '1438px 52px' }}
          />
        </svg>
      </div>

      {/* - dashboard preview. cinematic rise from far below with a slight rotateX pitch - */}
      {/* -  forward, then settles. no continuous motion once it lands.                                  - */}
      <motion.div
        initial    ={{ opacity: 0, y: 90, scale: 0.94, rotateX: 12 }}
        animate    ={{ opacity: 1, y: 0,  scale: 1,    rotateX: 0  }}
        transition ={{ delay: 0.7, duration: 1.55, ease: __ease_cinematic }}
        className  ="relative z-20 mt-10 px-4 sm:mt-12 sm:px-2 md:mt-20"
        style      ={{ transformPerspective: 1400, transformOrigin: '50% 0%' }}
      >

        {/* - static premium frame: liquid-glass ring + depth shadow. no animated beam, no mouse tilt. - */}
        <div className={__preview_frame_cls}>
          {__preview_card}

          {/* - outer frame ring, masked so it never draws a hairline across the gradient tail. - */}
          <div
            aria-hidden ="true"
            className   ="pointer-events-none absolute inset-0 rounded-2xl ring-1 ring-white/4 ring-inset sm:rounded-[32px]"
            style       ={{
              WebkitMaskImage: __preview_stroke_mask,
              maskImage      : __preview_stroke_mask,
            }}
          />
        </div>

      </motion.div>

    </section>
  )

}
