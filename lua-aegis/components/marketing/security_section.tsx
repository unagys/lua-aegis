'use client'

import { useEffect, useRef, useState }     from 'react'
import dynamic                             from 'next/dynamic'
import { motion, useInView }               from 'motion/react'
import { MARKETING_SECURITY }              from '@/lib/marketing_content'
import { WorldMap, type WorldMapDot }      from '@/components/marketing/world_map'
import type { GlobeConfig, GlobePosition } from '@/components/marketing/globe'

// - section after Analytics — "stable + secure, worldwide" pitch. the visual is the github-globe        - \\
// -  WebGL globe when the device supports it, falling back to the dotted world-map otherwise.            - \\
// - the globe pulls in three + three-globe (~heavy), so it's split out via next/dynamic (ssr:false,      - \\
// -  three touches window) AND only mounted once the section scrolls into view — initial page load never  - \\
// -  pays for it. WebGL support is probed client-side after mount to avoid an SSR/client markup mismatch.  - \\

// - dynamic, client-only. importing the type above is erased at compile, so three stays out of this  - \\
// -  module's bundle until the chunk actually loads.                                                   - \\
const World = dynamic(() => import('@/components/marketing/globe').then(m => m.World), { ssr: false })

const __viewport      = { once: true, amount: 0.1 } as const
const __ease_out_expo : [number, number, number, number] = [0.22, 1, 0.36, 1]

const __line_variants = {
  hidden  : { opacity: 0, y: 18, filter: 'blur(4px)' },
  visible : { opacity: 1, y: 0,  filter: 'blur(0px)' },
}

// - brand-tuned globe: near-black sphere, emerald hex landmasses + atmosphere, slow auto-spin. - \\
const __globe_config: GlobeConfig = {
  pointSize          : 4,
  globeColor         : '#0b1120',
  showAtmosphere     : true,
  atmosphereColor    : '#3ddc97',
  atmosphereAltitude : 0.12,
  emissive           : '#0b1120',
  emissiveIntensity  : 0.12,
  shininess          : 0.9,
  polygonColor       : 'rgba(61,220,151,0.45)',
  ambientLight       : '#3ddc97',
  directionalLeftLight: '#ffffff',
  directionalTopLight : '#ffffff',
  pointLight          : '#ffffff',
  arcTime            : 1400,
  arcLength          : 0.9,
  rings              : 1,
  maxRings           : 3,
  initialPosition    : { lat: 1.3521, lng: 103.8198 },
  autoRotate         : true,
  autoRotateSpeed    : 0.5,
}

// - arc palette mirrors the analytics stat colors (emerald / violet / amber) for visual continuity. - \\
const __c = { emerald: '#3ddc97', violet: '#a78bfa', amber: '#fbbf24' }

// - region anchors threaded through the arcs: Singapore / Jakarta / Sydney are the live edge regions, - \\
// -  the rest are global player hubs to read as worldwide reach.                                        - \\
const __globe_arcs: GlobePosition[] = [
  { order: 1, startLat: 1.3521,   startLng: 103.8198, endLat: -6.2088,  endLng: 106.8456, arcAlt: 0.1,  color: __c.emerald },
  { order: 1, startLat: 1.3521,   startLng: 103.8198, endLat: 35.6762,  endLng: 139.6503, arcAlt: 0.2,  color: __c.violet  },
  { order: 1, startLat: -6.2088,  startLng: 106.8456, endLat: -33.8688, endLng: 151.2093, arcAlt: 0.2,  color: __c.amber   },
  { order: 2, startLat: 1.3521,   startLng: 103.8198, endLat: 51.5074,  endLng: -0.1278,  arcAlt: 0.35, color: __c.emerald },
  { order: 2, startLat: -33.8688, startLng: 151.2093, endLat: 34.0522,  endLng: -118.2437,arcAlt: 0.3,  color: __c.violet  },
  { order: 2, startLat: 51.5074,  startLng: -0.1278,  endLat: 40.7128,  endLng: -74.006,  arcAlt: 0.2,  color: __c.emerald },
  { order: 3, startLat: 35.6762,  startLng: 139.6503, endLat: 1.3521,   endLng: 103.8198, arcAlt: 0.25, color: __c.amber   },
  { order: 3, startLat: 40.7128,  startLng: -74.006,  endLat: -23.5505, endLng: -46.6333, arcAlt: 0.3,  color: __c.emerald },
  { order: 3, startLat: -6.2088,  startLng: 106.8456, endLat: 28.6139,  endLng: 77.209,   arcAlt: 0.2,  color: __c.violet  },
  { order: 4, startLat: 1.3521,   startLng: 103.8198, endLat: 34.0522,  endLng: -118.2437,arcAlt: 0.4,  color: __c.emerald },
  { order: 4, startLat: 51.5074,  startLng: -0.1278,  endLat: 1.3521,   endLng: 103.8198, arcAlt: 0.35, color: __c.amber   },
  { order: 5, startLat: -33.8688, startLng: 151.2093, endLat: 1.3521,   endLng: 103.8198, arcAlt: 0.25, color: __c.emerald },
  { order: 5, startLat: 28.6139,  startLng: 77.209,   endLat: 51.5074,  endLng: -0.1278,  arcAlt: 0.3,  color: __c.violet  },
  { order: 6, startLat: -23.5505, startLng: -46.6333, endLat: 1.3521,   endLng: 103.8198, arcAlt: 0.45, color: __c.emerald },
]

// - dotted-map fallback links: same SEA/AU edge hub fanning out to global player regions. - \\
const __map_dots: WorldMapDot[] = [
  { start: { lat: 1.3521,   lng: 103.8198 }, end: { lat: -6.2088,  lng: 106.8456 } },
  { start: { lat: 1.3521,   lng: 103.8198 }, end: { lat: 51.5074,  lng: -0.1278  } },
  { start: { lat: 1.3521,   lng: 103.8198 }, end: { lat: 35.6762,  lng: 139.6503 } },
  { start: { lat: -6.2088,  lng: 106.8456 }, end: { lat: -33.8688, lng: 151.2093 } },
  { start: { lat: 51.5074,  lng: -0.1278  }, end: { lat: 40.7128,  lng: -74.006  } },
  { start: { lat: 40.7128,  lng: -74.006  }, end: { lat: -23.5505, lng: -46.6333 } },
  { start: { lat: -33.8688, lng: 151.2093 }, end: { lat: 34.0522,  lng: -118.2437} },
]

// - cheap WebGL capability probe. wrapped in try/catch because some locked-down browsers throw on - \\
// -  getContext rather than returning null.                                                          - \\
function __detect_webgl(): boolean {

  try {
    const canvas = document.createElement('canvas')
    return !!(window.WebGLRenderingContext && (canvas.getContext('webgl') || canvas.getContext('experimental-webgl')))
  } catch {
    return false
  }

}

/**
 * @description landing-page section after Analytics — worldwide stability + security pitch backed by
 * the WebGL globe (with a dotted world-map fallback when WebGL is unavailable).
 * @returns {JSX.Element}
 */
export function MarketingSecuritySection() {

  const { headline_line1, headline_line2, subhead } = MARKETING_SECURITY

  const visual_ref = useRef<HTMLDivElement>(null)
  const in_view    = useInView(visual_ref, { once: true, amount: 0.2 })

  // - null = undecided (pre-mount). decided client-side so SSR markup matches first paint. - \\
  const [webgl_ok, set_webgl_ok] = useState<boolean | null>(null)

  useEffect(() => {

    set_webgl_ok(__detect_webgl())

  }, [])

  const show_globe = webgl_ok === true && in_view

  return (
    <section className="relative isolate overflow-hidden pt-10 pb-32 sm:pt-14 sm:pb-44 lg:pt-16 lg:pb-56">

      <div className="mx-auto max-w-5xl px-6">

        {/* !!! HEADLINE + SUBHEAD (centered) !!! */}

        <div className="mx-auto max-w-2xl text-center">

          <motion.h2
            initial     ="hidden"
            whileInView ="visible"
            viewport    ={__viewport}
            transition  ={{ delayChildren: 0.1, staggerChildren: 0.14 }}
            className   ="font-normal text-4xl text-white sm:text-5xl md:text-6xl"
            style       ={{ letterSpacing: '-1.5px', lineHeight: 1.05 }}
          >
            <motion.span variants={__line_variants} transition={{ duration: 0.95, ease: __ease_out_expo }} className="block">
              {headline_line1}
            </motion.span>
            <motion.span variants={__line_variants} transition={{ duration: 0.95, ease: __ease_out_expo }} className="block">
              {headline_line2}
            </motion.span>
          </motion.h2>

          <motion.p
            initial     ={{ opacity: 0, y: 12, filter: 'blur(4px)' }}
            whileInView ={{ opacity: 1, y: 0,  filter: 'blur(0px)' }}
            viewport    ={__viewport}
            transition  ={{ delay: 0.45, duration: 0.85, ease: __ease_out_expo }}
            className   ="mx-auto mt-4 max-w-md text-pretty text-[14px] leading-[1.55] text-white/55 sm:mt-5 sm:text-[14.5px] lg:text-[15px]"
            style       ={{ letterSpacing: '-0.3px' }}
          >
            {subhead}
          </motion.p>

        </div>

        {/* !!! GLOBE / MAP VISUAL !!! */}
        {/* - square stage for the globe; the dotted-map fallback keeps its own 2:1 ratio inside it. - */}

        <div
          ref       ={visual_ref}
          className ="relative mx-auto mt-12 aspect-square w-full max-w-2xl sm:mt-16"
        >

          {/* - top fade so the globe's upper edge melts into the page bg instead of cutting hard. - */}
          <div className="pointer-events-none absolute inset-x-0 top-0 z-10 h-24 bg-gradient-to-b from-black to-transparent" />

          {show_globe ? (
            <div className="absolute inset-0">
              <World globeConfig={__globe_config} data={__globe_arcs} />
            </div>
          ) : webgl_ok === false ? (
            <div className="absolute inset-0 flex items-center justify-center">
              <WorldMap dots={__map_dots} lineColor="#3ddc97" className="max-w-2xl" />
            </div>
          ) : null}

        </div>

      </div>

    </section>
  )

}
