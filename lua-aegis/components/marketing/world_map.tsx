'use client'

import { useMemo, useRef } from 'react'
import { motion }         from 'motion/react'
import DottedMap          from 'dotted-map'
import { cn }             from '@/lib/utils'

// - dotted world-map fallback for the security section, shown when WebGL is unavailable. adapted from - \\
// -  the world-map component: a static dotted basemap (rendered once, memoized) plus animated great-    - \\
// -  circle arcs + pulsing endpoint dots between region anchors. theme is hardcoded dark to match the   - \\
// -  black marketing background (the source's next-themes hook is dropped — this surface is dark-only). - \\

export interface WorldMapDot {
  start: { lat: number; lng: number; label?: string }
  end  : { lat: number; lng: number; label?: string }
}

interface WorldMapProps {
  dots?     : WorldMapDot[]
  lineColor?: string
  className?: string
}

/**
 * @description dotted-basemap fallback with animated connection arcs. all colors are tuned for a
 * pure-black background; pass `dots` to draw region-to-region links.
 * @param {WorldMapProps} props arc list + line color + optional wrapper class
 * @returns {JSX.Element}
 */
export function WorldMap({ dots = [], lineColor = '#3ddc97', className }: WorldMapProps) {

  const svg_ref = useRef<SVGSVGElement>(null)

  // - basemap generation is pure + expensive, so memoize the data-uri once instead of per-render. - \\
  const svg_map = useMemo(() => {

    const map = new DottedMap({ height: 100, grid: 'diagonal' })

    return map.getSVG({
      radius         : 0.22,
      color          : '#FFFFFF40',
      shape          : 'circle',
      backgroundColor: 'transparent',
    })

  }, [])

  const project_point = (lat: number, lng: number) => {

    const x = (lng + 180) * (800 / 360)
    const y = (90 - lat) * (400 / 180)

    return { x, y }

  }

  const create_curved_path = (start: { x: number; y: number }, end: { x: number; y: number }) => {

    const mid_x = (start.x + end.x) / 2
    const mid_y = Math.min(start.y, end.y) - 50

    return `M ${start.x} ${start.y} Q ${mid_x} ${mid_y} ${end.x} ${end.y}`

  }

  return (
    <div className={cn('relative aspect-[2/1] w-full font-sans', className)}>

      <img
        src       ={`data:image/svg+xml;utf8,${encodeURIComponent(svg_map)}`}
        className ="pointer-events-none h-full w-full select-none [mask-image:linear-gradient(to_bottom,transparent,white_10%,white_90%,transparent)]"
        alt       ="world map"
        height    ="495"
        width     ="1056"
        draggable ={false}
      />

      <svg
        ref       ={svg_ref}
        viewBox   ="0 0 800 400"
        className ="pointer-events-none absolute inset-0 h-full w-full select-none"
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
              strokeWidth ="1"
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
                  <circle cx={x} cy={y} r="2" fill={lineColor} />
                  <circle cx={x} cy={y} r="2" fill={lineColor} opacity="0.5">
                    <animate attributeName="r"       from="2"   to="8" dur="1.5s" begin="0s" repeatCount="indefinite" />
                    <animate attributeName="opacity" from="0.5" to="0" dur="1.5s" begin="0s" repeatCount="indefinite" />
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
