import type { metric_tone } from '../playground.models'

interface sparkline_props {
  label: string
  points: number[]
  tone: metric_tone
}

const __tone_color: Record<metric_tone, string> = {
  info: '#5bbbe3',
  accent: '#9c6ee7',
  warn: '#f1b13d',
}

const __build_path = (points: number[], width: number, height: number) => {
  if (points.length === 0) return ''

  const max = Math.max(...points)
  const min = Math.min(...points)
  const range = Math.max(1, max - min)
  const step = points.length === 1 ? width : width / (points.length - 1)

  return points.map((point, index) => {
    const x = Math.round(index * step)
    const y = Math.round(height - ((point - min) / range) * (height - 10) - 5)
    return `${index === 0 ? 'M' : 'L'} ${x} ${y}`
  }).join(' ')
}

/**
 * Render the soft filled area trend used by the reference metric cards.
 *
 * @param props Trend label, values, and semantic tone.
 * @returns A compact accessible area chart.
 */
export function Sparkline({ label, points, tone }: sparkline_props) {
  const summary = points.length > 0 ? `${label}: ${points[0]} to ${points[points.length - 1]}` : `${label}: no data`
  const line_path = __build_path(points, 320, 54)
  const area_path = line_path ? `${line_path} L 320 64 L 0 64 Z` : ''
  const color = __tone_color[tone]
  const gradient_id = `sparkline-${tone}-${label.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`

  return (
    <div aria-label={summary} className={`sparkline sparkline_${tone}`} role="img">
      <span className="sr_only">{summary}</span>
      <svg aria-hidden="true" preserveAspectRatio="none" viewBox="0 0 320 64">
        <defs>
          <linearGradient id={gradient_id} x1="0" x2="0" y1="0" y2="1">
            <stop offset="0" stopColor={color} stopOpacity="0.52" />
            <stop offset="1" stopColor={color} stopOpacity="0.03" />
          </linearGradient>
        </defs>
        {area_path ? <path d={area_path} fill={`url(#${gradient_id})`} /> : null}
        {line_path ? <path d={line_path} fill="none" stroke={color} strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" vectorEffect="non-scaling-stroke" /> : null}
      </svg>
    </div>
  )
}
