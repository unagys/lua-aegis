'use client'

// - lightweight svg charts for the droplet-vm widget: MiniSpark (metric-card line) + MetricArea  - \\
// - (the big live area chart). custom svg instead of recharts so live re-renders stay cheap and   - \\
// - the motion draw-in + pulsing head dot match the reference. auto-scales to the ring's min/max.  - \\

import { useId }  from 'react'
import { motion } from 'motion/react'

interface path_pair { line: string; area: string; head: { x: number; y: number } }

/**
 * @description build smooth (catmull-rom → bezier) line + closed area paths from a value ring.
 *   auto-scales y to the ring's min/max with a small headroom so the trend fills the box.
 * @param {number[]} values
 * @param {number} w
 * @param {number} h
 * @returns {path_pair}
 */
function build_path(values: number[], w: number, h: number): path_pair {

  const __n = values.length
  if (__n === 0) return { line: '', area: '', head: { x: w, y: h } }

  const __min = Math.min(...values)
  const __max = Math.max(...values)
  const __pad = (__max - __min) * 0.18 || 1
  const __lo  = __min - __pad
  const __hi  = __max + __pad

  const __pts = values.map((v, i) => ({
    x: __n === 1 ? w : (i / (__n - 1)) * w,
    y: h - ((v - __lo) / (__hi - __lo)) * h,
  }))

  let __line = `M ${__pts[0].x.toFixed(1)} ${__pts[0].y.toFixed(1)}`
  for (let i = 0; i < __pts.length - 1; i++) {
    const __p0 = __pts[i - 1] ?? __pts[i]
    const __p1 = __pts[i]
    const __p2 = __pts[i + 1]
    const __p3 = __pts[i + 2] ?? __p2
    const __c1x = __p1.x + (__p2.x - __p0.x) / 6
    const __c1y = __p1.y + (__p2.y - __p0.y) / 6
    const __c2x = __p2.x - (__p3.x - __p1.x) / 6
    const __c2y = __p2.y - (__p3.y - __p1.y) / 6
    __line += ` C ${__c1x.toFixed(1)} ${__c1y.toFixed(1)}, ${__c2x.toFixed(1)} ${__c2y.toFixed(1)}, ${__p2.x.toFixed(1)} ${__p2.y.toFixed(1)}`
  }

  const __head = __pts[__pts.length - 1]
  const __area = `${__line} L ${w} ${h} L 0 ${h} Z`
  return { line: __line, area: __area, head: __head }

}

interface mini_spark_props { values: number[]; color: string; width?: number; height?: number }

/**
 * @description tiny single-stroke sparkline for a metric card. fades + draws in on mount.
 * @param {mini_spark_props} props
 * @returns {JSX.Element}
 */
export function MiniSpark({ values, color, width = 96, height = 28 }: mini_spark_props) {

  const __uid = useId()
  const __p   = build_path(values, width, height)

  return (
    <svg width="100%" height={height} viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" className="overflow-visible">
      <defs>
        <linearGradient id={`ms_${__uid}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%"   stopColor={color} stopOpacity={0.22} />
          <stop offset="100%" stopColor={color} stopOpacity={0}    />
        </linearGradient>
      </defs>
      {__p.area && <path d={__p.area} fill={`url(#ms_${__uid})`} />}
      <motion.path
        d={__p.line} fill="none" stroke={color} strokeWidth={1.5}
        strokeLinecap="round" strokeLinejoin="round"
        initial={{ pathLength: 0, opacity: 0 }}
        animate={{ pathLength: 1, opacity: 1 }}
        transition={{ duration: 0.6, ease: 'easeOut' }}
      />
    </svg>
  )

}

interface metric_area_props { values: number[]; color: string; height?: number }

/**
 * @description the big live area chart. gradient fill + drawn stroke + a pulsing head dot at the
 *   newest sample. re-renders cheaply as the ring shifts; only the mount does the draw animation.
 * @param {metric_area_props} props
 * @returns {JSX.Element}
 */
export function MetricArea({ values, color, height = 92 }: metric_area_props) {

  const __uid = useId()
  const __w   = 320
  const __p   = build_path(values, __w, height)

  return (
    <svg width="100%" height={height} viewBox={`0 0 ${__w} ${height}`} preserveAspectRatio="none" className="overflow-visible">
      <defs>
        <linearGradient id={`ma_${__uid}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%"   stopColor={color} stopOpacity={0.28} />
          <stop offset="60%"  stopColor={color} stopOpacity={0.08} />
          <stop offset="100%" stopColor={color} stopOpacity={0}    />
        </linearGradient>
      </defs>
      {__p.area && (
        <motion.path
          key={`area_${color}`} d={__p.area} fill={`url(#ma_${__uid})`}
          initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.5 }}
        />
      )}
      <motion.path
        key={`line_${color}`} d={__p.line} fill="none" stroke={color} strokeWidth={1.75}
        strokeLinecap="round" strokeLinejoin="round"
        initial={{ pathLength: 0 }} animate={{ pathLength: 1 }}
        transition={{ duration: 0.8, ease: 'easeOut' }}
      />
      {__p.line && (
        <>
          <motion.circle
            cx={__p.head.x} cy={__p.head.y} r={6} fill={color}
            initial={{ opacity: 0.35 }} animate={{ opacity: 0, scale: 2.2 }}
            transition={{ duration: 1.4, repeat: Infinity, ease: 'easeOut' }}
            style={{ transformOrigin: `${__p.head.x}px ${__p.head.y}px` }}
          />
          <circle cx={__p.head.x} cy={__p.head.y} r={2.4} fill={color} />
        </>
      )}
    </svg>
  )

}
