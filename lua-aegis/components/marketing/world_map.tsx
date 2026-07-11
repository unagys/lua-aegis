'use client'

import { useRef }  from 'react'
import { motion }  from 'motion/react'
import DottedMap   from 'dotted-map'
import { cn }      from '@/lib/utils'

// - dotted world-map with animated great-circle arcs between region anchors. adapted from the Aceternity - \\
// -  world-map, with two fixes: (1) dark-only theme (next-themes dropped) for the black marketing bg,     - \\
// -  (2) dots are placed via dotted-map's own getPin() projection — the original hand-rolled equirect      - \\
// -  projectPoint() didn't line up with the generated basemap. the overlay svg shares the basemap's        - \\
// -  viewBox so pins land exactly on the dotted countries.                                                  - \\

export interface WorldMapDot {
  start: { lat: number; lng: number; label?: string }
  end  : { lat: number; lng: number; label?: string }
}

interface WorldMapProps {
  dots?     : WorldMapDot[]
  lineColor?: string
  className?: string
}

const __map_height = 100

// - the dotted basemap is fully static (no props) and EXPENSIVE: getSVG() emits a ~1 MB string of    - \\
// -  thousands of <circle>. the old per-instance useMemo([]) still re-ran on EVERY SSR request (a      - \\
// -  fresh component instance per request → memo cache never reused), burning ~1.9s CPU + inlining a   - \\
// -  1.1 MB data-URI on every hit, which saturated the server under load. build it ONCE per process    - \\
// -  at module scope and reuse the string, the projection instance, and the pre-encoded data-URI.       - \\
const __dotted = new DottedMap({ height: __map_height, grid: 'diagonal' })
const __svg_map = __dotted.getSVG({
  radius         : 0.22,
  color          : '#FFFFFF80',
  shape          : 'circle',
  backgroundColor: 'transparent',
})
const __vb_match     = __svg_map.match(/viewBox="0 0 ([\d.]+) ([\d.]+)"/)
const __view_w       = __vb_match ? +__vb_match[1] : 210
const __view_h       = __vb_match ? +__vb_match[2] : __map_height
const __svg_data_uri = `data:image/svg+xml;utf8,${encodeURIComponent(__svg_map)}`

/**
 * @description dotted-basemap with animated connection arcs, aligned to the basemap projection. all
 * colors are tuned for a pure-black background; pass `dots` to draw region-to-region links.
 * @param {WorldMapProps} props arc list + line color + optional wrapper class
 * @returns {JSX.Element}
 */
export function WorldMap({ dots = [], lineColor = '#3ddc97', className }: WorldMapProps) {

  const svg_ref = useRef<SVGSVGElement>(null)

  const project_point = (lat: number, lng: number) => {

    const pin = __dotted.getPin({ lat, lng })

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
        src       ={__svg_data_uri}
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
      </svg>

    </div>
  )

}
