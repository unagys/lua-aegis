'use client'

import { useRef }           from 'react'
import { motion }           from 'motion/react'
import { cn }               from '@/lib/utils'
import { public_asset_url } from '@/lib/public_asset_url'
import { __world_map_view_w,
         __world_map_view_h,
         __world_map_pins } from '@/lib/world_map_projection'

// - dotted world-map with animated great-circle arcs between region anchors. adapted from the Aceternity - \\
// -  world-map, with two fixes: (1) dark-only theme (next-themes dropped) for the black marketing bg,     - \\
// -  (2) dots are placed via dotted-map's own getPin() projection — the original hand-rolled equirect      - \\
// -  projectPoint() didn't line up with the generated basemap. that projection now runs at build time      - \\
// -  (see lib/world_map_projection.ts). the overlay svg shares the basemap's viewBox so pins land exactly  - \\
// -  on the dotted countries.                                                                              - \\

export interface WorldMapDot {
  start: { lat: number; lng: number; label?: string }
  end  : { lat: number; lng: number; label?: string }
}

interface WorldMapProps {
  dots?     : WorldMapDot[]
  lineColor?: string
  className?: string
}

// - the dotted basemap is fully static (no props), so it is pre-rendered at build time by            - \\
// -  scripts/build_dotted_map.ts. generating it here instead pulled dotted-map -> proj4 (~391 KB)     - \\
// -  into the landing bundle and inlined a ~1 MB data-URI into the HTML on every request. the svg is  - \\
// -  byte-identical to the old getSVG() output; regenerate it whenever the map parameters change.     - \\
const __view_w      = __world_map_view_w
const __view_h      = __world_map_view_h
const __basemap_src = public_asset_url('/assets/marketing/world_map/basemap.svg')

/**
 * @description look up a pre-projected basemap coordinate — mirrors __pin_key in the build script
 * @param {number} lat - latitude of the anchor
 * @param {number} lng - longitude of the anchor
 * @returns {string} lookup key into the generated projection table
 */
function world_map_pin_key(lat: number, lng: number): string {

  return `${lat},${lng}`

}

/**
 * @description dotted-basemap with animated connection arcs, aligned to the basemap projection. all
 * colors are tuned for a pure-black background; pass `dots` to draw region-to-region links.
 * @param {WorldMapProps} props arc list + line color + optional wrapper class
 * @returns {JSX.Element}
 */
export function WorldMap({ dots = [], lineColor = '#3ddc97', className }: WorldMapProps) {

  const svg_ref = useRef<SVGSVGElement>(null)

  const labeled_points = [...new Map<string, WorldMapDot['start']>(
    dots
      .flatMap(dot => [dot.start, dot.end])
      .filter(point => Boolean(point.label))
      .map(point => [world_map_pin_key(point.lat, point.lng), point]),
  ).values()]

  const project_point = (lat: number, lng: number) => {

    // - coordinates are resolved at build time. an unlisted anchor means __anchors in - \\
    // -  scripts/build_dotted_map.ts needs the same coordinate added, then a rebuild.  - \\
    const pin = __world_map_pins[world_map_pin_key(lat, lng)]
    if (!pin) return { x: 0, y: 0 }

    return { x: pin.x, y: pin.y }

  }

  // - lift the control point proportionally to the chord length so long links arc more than short ones. - \\
  const create_curved_path = (start: { x: number; y: number }, end: { x: number; y: number }) => {

    const mid_x = (start.x + end.x) / 2
    const dist  = Math.hypot(end.x - start.x, end.y - start.y)
    const mid_y = Math.min(start.y, end.y) - dist * 0.22

    return `M ${start.x} ${start.y} Q ${mid_x} ${mid_y} ${end.x} ${end.y}`

  }

  // - sizes are in the basemap's small (≈210×100) coordinate space, so they scale with the dots. - \\
  const stroke_w = __view_h * 0.004
  const dot_r    = __view_h * 0.007
  const pulse_r  = __view_h * 0.026

  return (
    <div className={cn('relative aspect-[2/1] w-full font-sans', className)}>

      <img
        src       ={__basemap_src}
        className ="pointer-events-none h-full w-full select-none [mask-image:linear-gradient(to_bottom,transparent,white_10%,white_90%,transparent)]"
        alt       ="world map"
        draggable ={false}
      />

      <svg
        ref       ={svg_ref}
        viewBox   ={`0 0 ${__view_w} ${__view_h}`}
        className ="pointer-events-none absolute inset-0 h-full w-full select-none overflow-visible"
        preserveAspectRatio="none"
        style     ={{ overflow: 'visible' }}
      >
        {dots.map((dot, i) => {

          const start_point = project_point(dot.start.lat, dot.start.lng)
          const end_point   = project_point(dot.end.lat,   dot.end.lng)

          return (
            <motion.path
              key         ={`path-${i}`}
              d           ={create_curved_path(start_point, end_point)}
              fill        ="none"
              stroke      ="url(#world-map-line)"
              strokeWidth ={stroke_w}
              initial     ={{ pathLength: 0 }}
              whileInView ={{ pathLength: 1 }}
              viewport    ={{ once: true }}
              transition  ={{ duration: 1, delay: 0.4 * i, ease: 'easeOut' }}
            />
          )

        })}

        <defs>
          <linearGradient id="world-map-line" x1="0%" y1="0%" x2="100%" y2="0%">
            <stop offset="0%"   stopColor="white"     stopOpacity="0" />
            <stop offset="5%"   stopColor={lineColor} stopOpacity="1" />
            <stop offset="95%"  stopColor={lineColor} stopOpacity="1" />
            <stop offset="100%" stopColor="white"     stopOpacity="0" />
          </linearGradient>
        </defs>

        {dots.map((dot, i) => (
          <g key={`points-${i}`}>
            {[dot.start, dot.end].map((point, j) => {

              const { x, y } = project_point(point.lat, point.lng)

              return (
                <g key={`pt-${i}-${j}`}>
                  <circle cx={x} cy={y} r={dot_r} fill={lineColor} />
                  <circle cx={x} cy={y} r={dot_r} fill={lineColor} opacity="0.5">
                    <animate attributeName="r"       from={dot_r} to={pulse_r} dur="1.5s" begin="0s" repeatCount="indefinite" />
                    <animate attributeName="opacity" from="0.5"   to="0"       dur="1.5s" begin="0s" repeatCount="indefinite" />
                  </circle>
                </g>
              )

            })}
          </g>
        ))}

        {labeled_points.map(point => {

          const { x, y } = project_point(point.lat, point.lng)
          const align_left = x > __view_w * 0.72

          return (
            <text
              key        ={`label-${world_map_pin_key(point.lat, point.lng)}`}
              x          ={x + (align_left ? -2 : 2)}
              y          ={y - 1.8}
              fill       ="rgba(255,255,255,0.72)"
              stroke     ="rgba(0,0,0,0.92)"
              strokeWidth={1.1}
              paintOrder ="stroke"
              textAnchor ={align_left ? 'end' : 'start'}
              fontSize   ={3}
              fontWeight ={500}
            >
              {point.label}
            </text>
          )

        })}
      </svg>

    </div>
  )

}
