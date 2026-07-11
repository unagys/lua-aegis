'use client'

import { motion }                     from 'motion/react'
import { MARKETING_SECURITY }         from '@/lib/marketing_content'
import { WorldMap, type WorldMapDot } from '@/components/marketing/world_map'

// - section after Analytics — "stable + secure, worldwide" pitch. the visual is the dotted world-map  - \\
// -  with arcs between our real edge regions (Singapore hub + US East + Europe), and the headline       - \\
// -  overlaid bottom-left (text-shadow for readability over the dots). the scroll-in animation mirrors   - \\
// -  the Users section (staggered blur/fade-up, ease-out-expo).                                           - \\
// - note: a WebGL 3D globe was tried here and dropped on purpose — too heavy/showy + it fought the       - \\
// -  headline for space (UX issue). the same globe component still lives in components/marketing/globe   - \\
// -  and is reused by the operator System tab (_globe/system_globe.tsx), so it stays.                    - \\

// - motion values copied from users_section so the on-show reveal feels identical. - \\
const __viewport      = { once: true, amount: 0.1 } as const
const __ease_out_expo : [number, number, number, number] = [0.16, 1, 0.3, 1]

const __line_variants = {
  hidden  : { opacity: 0, y: 24, filter: 'blur(8px)' },
  visible : { opacity: 1, y: 0,  filter: 'blur(0px)' },
}

// - REAL deployment regions. coords mirror app/(dashboard)/sync/system/_globe/system_globe.tsx        - \\
// -  __region_coords — Singapore is the hub, US East + Europe are the edge nodes (from AUTH_NODES).     - \\
const __region = {
  sg: { lat: 1.29, lng: 103.85 }, // - Singapore (hub) - \\
  us: { lat: 39.0, lng: -77.0  }, // - US East          - \\
  eu: { lat: 50.1, lng: 8.7    }, // - Europe           - \\
}

// - dotted-map links: the three real nodes, fully meshed. - \\
const __map_dots: WorldMapDot[] = [
  { start: __region.sg, end: __region.us },
  { start: __region.sg, end: __region.eu },
  { start: __region.us, end: __region.eu },
]

/**
 * @description headline + subhead block, with the same staggered on-show reveal as the Users section.
 * the text-shadow keeps it readable where it overlays the map.
 * @returns {JSX.Element}
 */
function HeadlineBlock() {

  const { headline_line1, headline_line2, subhead } = MARKETING_SECURITY

  return (
    <>
      <motion.h2
        initial     ="hidden"
        whileInView ="visible"
        viewport    ={__viewport}
        transition  ={{ delayChildren: 0.25, staggerChildren: 0.1 }}
        className   ="font-normal text-4xl whitespace-nowrap text-white sm:text-5xl md:text-6xl [text-shadow:0_2px_30px_rgba(0,0,0,0.95)]"
        style       ={{ letterSpacing: '-1.5px', lineHeight: 1.05 }}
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
        transition  ={{ delay: 0.55, duration: 0.6, ease: __ease_out_expo }}
        className   ="mt-4 max-w-md text-pretty text-[14px] leading-[1.55] text-white/65 sm:mt-5 sm:text-[14.5px] lg:text-[15px] [text-shadow:0_1px_16px_rgba(0,0,0,0.95)]"
        style       ={{ letterSpacing: '-0.3px' }}
      >
        {subhead}
      </motion.p>
    </>
  )

}

/**
 * @description landing-page section after Analytics — worldwide stability + security pitch with a
 * dotted world-map of our real edge regions, headline overlaid bottom-left.
 * @returns {JSX.Element}
 */
export function MarketingSecuritySection() {

  return (
    <section className="relative isolate overflow-hidden pt-4 pb-32 sm:pt-6 sm:pb-44 lg:pt-8 lg:pb-56">

      <div className="mx-auto max-w-5xl px-6 sm:px-8 lg:px-10">

        <div className="relative">

          {/* - world sticks out slightly left (toward the headline) while its right edge stays at 99% to - */}
          {/* -  match the Analytics chart's clamped endpoint (1188/1200). width 102% − 3% left = 99% right. - */}
          <div className="relative aspect-[2/1] w-[102%] -ml-[3%]">

            <div className="absolute inset-0"><WorldMap dots={__map_dots} lineColor="#3ddc97" className="h-full" /></div>

            <div className="pointer-events-none absolute inset-y-0 left-0 z-10 w-2/5 bg-gradient-to-r from-black via-black/55 to-transparent" />

            {/* - dark reveal: a soft black→transparent gradient (twice the width) slides left, so the     - */}
            {/* -  world uncovers right → left with a feathered edge instead of a hard wipe.                - */}
            <motion.div
              aria-hidden  ="true"
              initial     ={{ x: '0%'    }}
              whileInView ={{ x: '-100%' }}
              viewport    ={__viewport}
              transition  ={{ duration: 1.6, ease: __ease_out_expo }}
              style       ={{ willChange: 'transform' }}
              className   ="pointer-events-none absolute inset-y-0 left-0 z-[16] w-[200%] bg-gradient-to-r from-black from-45% to-transparent"
            />

          </div>

          {/* - sm+: bottom-left radial scrim behind the overlaid headline (mobile drops the text below - */}
          {/* -  the map instead, so no scrim is needed there).                                          - */}
          <div className="pointer-events-none absolute inset-0 z-10 hidden bg-[radial-gradient(ellipse_85%_82%_at_0%_100%,#000_48%,rgba(0,0,0,0.78)_68%,transparent_88%)] sm:block" />

          {/* !!! HEADLINE + SUBHEAD — below the world on mobile (the map is too short to overlay), - */}
          {/* -  overlaid bottom-left on sm+.                                                          - */}
          <div className="relative z-20 mt-6 flex max-w-md flex-col text-left sm:absolute sm:bottom-0 sm:left-0 sm:mt-0 sm:-translate-x-4 sm:pb-8 lg:-translate-x-6 lg:pb-12">
            <HeadlineBlock />
          </div>

        </div>

      </div>

    </section>
  )

}
