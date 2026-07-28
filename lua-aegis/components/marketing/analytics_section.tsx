'use client'

import { motion }              from 'motion/react'
import Image                   from 'next/image'
import { WindowsIcon, AppleIcon, MacosIcon, AndroidIcon } from '@/components/marketing/brand_icons'
import { MARKETING_ANALYTICS, type MarketingStatIcon, type MarketingAnalyticsStat } from '@/lib/marketing_content'
import { cn }                  from '@/lib/utils'
import { marketing_asset_url } from '@/lib/marketing_asset_url'

// - section 5 — "see what's running, from every angle" pitch. composition mirrors sections 3 + 4: - \\
// -   - chart fills the container width.                                                            - \\
// -   - text overlay (headline + subhead) anchored at the chart's top-LEFT corner, sticks slightly   - \\
// -     out left.                                                                                     - \\
// -   - radial mask on the chart wrapper fades the top-left region to transparent so the text reads   - \\
// -     on pure-black page bg instead of grid lines + curve fill.                                       - \\
// -   - 4-up stats grid below — Platform Split / Game / Executor / Others.                              - \\
// - chart design follows the spec: thin stroke, dense "90 days" wobbles, double-stroke (blurred glow + - \\
// -  crisp inner) and a solid endpoint dot wrapped by a halo ring. no version markers (per spec).        - \\

const __viewport      = { once: true, amount: 0.1 } as const
// - apple-style ease-out, gentler than ease-out-expo. less aggressive deceleration → smoother feel. - \\
const __ease_out_expo : [number, number, number, number] = [0.22, 1, 0.36, 1]

const __line_variants = {
  hidden  : { opacity: 0, y: 18, filter: 'blur(4px)' },
  visible : { opacity: 1, y: 0,  filter: 'blur(0px)' },
}

// - 80-segment cubic-bezier curve, generated programmatically from a deterministic                   - \\
// -  multi-frequency sine pattern so the chart never repeats the exact wobble of any reference SVG.    - \\
// -   - baseline descends linearly 340 → 30 over x=0..1200 (full viewBox width)                          - \\
// -   - three superimposed sines at different periods (mid/long/short) layer onto the baseline → looks   - \\
// -     like real noisy daily-execution data, not a synthetic clean wave                                 - \\
// -   - amplitude is bell-shaped: enveloped by 4·t·(1−t) so the curve hugs the exact endpoints (0, 340)  - \\
// -     and (1200, 30) — clean entry and exit, rich variation in the middle                              - \\
// -   - control points placed at 1/3 of each ~15-unit segment for near-horizontal tangents             - \\
function __generate_chart_curve(): string {

  const N = 80

  const compute_y = (i: number): number => {

    if (i === 0) return 340
    if (i === N) return 30

    const t                  = i / N
    const baseline           = 340 - 310 * t
    const wave_long          = Math.sin(i * 0.13       ) * 32
    const wave_mid           = Math.sin(i * 0.41       ) * 20
    const wave_short         = Math.sin(i * 1.27 + 0.5 ) * 9
    const damp_envelope      = 4 * t * (1 - t)
    const amplitude_growth   = 0.5 + 0.5 * t

    return baseline + (wave_long + wave_mid + wave_short) * amplitude_growth * damp_envelope

  }

  // - x range capped at 1188 (= 99% of viewBox width) instead of full 1200 so the endpoint dot can - \\
  // -  sit at SVG x=1188 with a few-pixel buffer to the wrapper's right edge — prevents the dot from  - \\
  // -  being clipped by section's overflow-hidden on narrower viewports.                              - \\
  const compute_x = (i: number): number => (i / N) * 1188

  const segments: string[] = [`M0,${compute_y(0).toFixed(2)}`]

  for (let i = 1; i <= N; i++) {

    const x      = compute_x(i)
    const y      = compute_y(i)
    const prev_x = compute_x(i - 1)
    const prev_y = compute_y(i - 1)

    const dx   = x - prev_x
    const cp1x = prev_x + dx * 0.33
    const cp2x = x      - dx * 0.33

    segments.push(`C${cp1x.toFixed(2)},${prev_y.toFixed(2)} ${cp2x.toFixed(2)},${y.toFixed(2)} ${x.toFixed(2)},${y.toFixed(2)}`)

  }

  return segments.join(' ')

}

const __chart_curve = __generate_chart_curve()
const __chart_fill  = `${__chart_curve} L 1188 360 L 0 360 Z`

// - radial mask anchored at (0%, 0%) — knocks out the chart's top-left corner so the headline reads - \\
// -  on pure-black instead of dim grid lines.                                                          - \\
const __chart_mask = 'radial-gradient(ellipse 70% 60% at 0% 0%, transparent 35%, rgba(0,0,0,0.4) 65%, black 90%)'

// - stat icons ship as 256–512px pngs but never render above 22 css px. 44 is the 2x slot size, so - \\
// -  next/image emits an avif of a few hundred bytes instead of a third of a megabyte each.          - \\
const __icon_px = 44

/**
 * @description one stat icon bitmap — next/image for raster sources, plain img for svg
 * @param {string} src - resolved asset url
 * @param {string} alt - accessible label, empty for the decorative back-glow copy
 * @param {string} class_name - tailwind classes applied to the rendered element
 * @param {boolean} decorative - true → hidden from the a11y tree
 * @returns {JSX.Element}
 */
function StatIconBitmap({ src, alt, class_name, decorative }: { src: string; alt: string; class_name: string; decorative?: boolean }) {

  // - the optimizer rejects svg unless dangerouslyAllowSVG is on, and svg is already tiny anyway. - \\
  if (src.toLowerCase().includes('.svg')) {

    return <img src={src} alt={alt} aria-hidden={decorative ? 'true' : undefined} loading="lazy" decoding="async" className={class_name} />

  }

  return (
    <Image
      src        ={src}
      alt        ={alt}
      width      ={__icon_px}
      height     ={__icon_px}
      aria-hidden={decorative ? 'true' : undefined}
      loading    ="lazy"
      className  ={class_name}
    />
  )

}

/**
 * @description compact icon row for a stat cell — game / executor logos as rounded app-icon tiles,
 *   or country flags as circles. each mark sits over a blurred, scaled duplicate of itself so the
 *   glow takes the logo's own color, mirroring the dashboard top-games row ("back glow").
 * @param {MarketingStatIcon[]} icons - logos / flags to render, in order
 * @param {'tile' | 'circle'} shape - 'tile' → rounded square (logos), 'circle' → flags
 * @param {boolean} framed - true → subtle tile surface + ring; false → bare mark + glow only
 * @returns {JSX.Element}
 */
function StatLogoRow({ icons, shape, framed }: { icons: MarketingStatIcon[]; shape: 'tile' | 'circle'; framed: boolean }) {

  const radius = shape === 'circle' ? 'rounded-full' : 'rounded-md'

  return (
    <span
      className ="mt-1 flex items-center gap-1.5 sm:gap-2"
      aria-label={icons.map(icon => icon.alt).join(', ')}
    >
      {icons.map(icon => (
        <span key={icon.src} className="relative size-[18px] shrink-0 sm:size-[22px]" title={icon.alt}>
          {/* - blurred + scaled duplicate behind → colored back-glow, same trick as the dashboard. - */}
          <StatIconBitmap
            src        ={marketing_asset_url(icon.src)}
            alt        =""
            decorative
            class_name ={cn('absolute inset-0 size-full scale-110 object-cover opacity-60 blur-[5px]', radius)}
          />
          {/* - crisp mark. framed → subtle tile so mixed backgrounds read as one set; bare → icon only. - */}
          <span className={cn('relative block size-full overflow-hidden', radius, framed && 'bg-white/[0.06] ring-1 ring-white/10')}>
            <StatIconBitmap src={marketing_asset_url(icon.src)} alt={icon.alt} class_name="size-full object-cover" />
          </span>
        </span>
      ))}
    </span>
  )

}

/**
 * @description landing-page section 5 — analytics chart with stats grid
 * @returns {JSX.Element}
 */
export function MarketingAnalyticsSection() {

  const { headline_line1, headline_line2, subhead, axis, stats } = MARKETING_ANALYTICS

  return (
    <section className="relative isolate overflow-hidden pt-10 pb-32 sm:pt-14 sm:pb-44 lg:pt-16 lg:pb-56">

      <div className="mx-auto max-w-5xl px-6">

        {/* !!! CHART + OVERLAY TEXT !!! */}

        <div className="relative">

          {/* - text — stacks ABOVE the chart on mobile (normal flow), absolutely overlays the chart's   - */}
          {/* -  top-left corner on sm+. mobile gets mb-6 to separate from the chart underneath.           - */}
          <div className="relative z-20 mb-6 max-w-md text-left sm:absolute sm:top-0 sm:left-0 sm:mb-0 sm:-translate-x-4 sm:translate-y-[-12%] sm:pt-4 sm:pl-2 md:max-w-lg lg:-translate-x-6">

            <motion.h2
              initial     ="hidden"
              whileInView ="visible"
              viewport    ={__viewport}
              transition  ={{ delayChildren: 0.1, staggerChildren: 0.14 }}
              className   ="font-normal text-4xl text-white sm:text-5xl md:text-6xl"
              style       ={{ letterSpacing: '-1.5px', lineHeight: 1.05 }}
            >
              <motion.span
                variants    ={__line_variants}
                transition  ={{ duration: 0.95, ease: __ease_out_expo }}
                className   ="block"
              >
                {headline_line1}
              </motion.span>
              <motion.span
                variants    ={__line_variants}
                transition  ={{ duration: 0.95, ease: __ease_out_expo }}
                className   ="block"
              >
                {headline_line2}
              </motion.span>
            </motion.h2>

            <motion.p
              initial     ={{ opacity: 0, y: 12, filter: 'blur(4px)' }}
              whileInView ={{ opacity: 1, y: 0,  filter: 'blur(0px)' }}
              viewport    ={__viewport}
              transition  ={{ delay: 0.45, duration: 0.85, ease: __ease_out_expo }}
              className   ="mt-4 mr-auto max-w-md text-pretty text-[14px] leading-[1.55] text-white/55 sm:mt-5 sm:text-[14.5px] lg:text-[15px]"
              style       ={{ letterSpacing: '-0.3px' }}
            >
              {subhead}
            </motion.p>

          </div>

          {/* - chart canvas wrapper. mask fades top-left so the sm+ absolute text overlay reads cleanly. - */}
          <div
            className ="relative h-75 w-full sm:h-95 lg:h-115"
            style     ={{ WebkitMaskImage: __chart_mask, maskImage: __chart_mask }}
          >

            <svg
              viewBox             ="0 0 1200 360"
              preserveAspectRatio ="none"
              className           ="absolute inset-0 h-full w-full overflow-visible"
              aria-hidden         ="true"
            >
              <defs>
                {/* - emerald area fill: bright at the curve, fades to transparent at the bottom. - */}
                <linearGradient id="chart-area-fill" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%"   stopColor="#3ddc97" stopOpacity="0.22" />
                  <stop offset="100%" stopColor="#3ddc97" stopOpacity="0"    />
                </linearGradient>
                {/* - generous bloom for the underlying glow stroke; the crisp top stroke skips this. - */}
                <filter id="chart-line-glow" x="-10%" y="-10%" width="120%" height="120%">
                  <feGaussianBlur stdDeviation="2.5" />
                </filter>
              </defs>

              {/* - 3 horizontal grid lines, sit inside the 24..1176 padded chart box. - */}
              <motion.g
                initial     ={{ opacity: 0 }}
                whileInView ={{ opacity: 1 }}
                viewport    ={__viewport}
                transition  ={{ delay: 0.4, duration: 0.5, ease: __ease_out_expo }}
              >
                <line x1="0" x2="1200" y1="103.5" y2="103.5" stroke="rgba(255,255,255,0.04)" strokeWidth="1" />
                <line x1="0" x2="1200" y1="177"   y2="177"   stroke="rgba(255,255,255,0.04)" strokeWidth="1" />
                <line x1="0" x2="1200" y1="250.5" y2="250.5" stroke="rgba(255,255,255,0.04)" strokeWidth="1" />
              </motion.g>

              {/* - area fill below the curve, fades in once the line is mostly drawn. - */}
              <motion.path
                d           ={__chart_fill}
                fill        ="url(#chart-area-fill)"
                initial     ={{ opacity: 0 }}
                whileInView ={{ opacity: 1 }}
                viewport    ={__viewport}
                transition  ={{ delay: 1.4, duration: 0.7, ease: __ease_out_expo }}
              />

              {/* - outer GLOW stroke (thicker + blurred + lower opacity). draws first.               - */}
              <motion.path
                d              ={__chart_curve}
                fill           ="none"
                stroke         ="#3ddc97"
                strokeWidth    ="3"
                strokeLinecap  ="round"
                strokeLinejoin ="round"
                vectorEffect   ="non-scaling-stroke"
                filter         ="url(#chart-line-glow)"
                opacity        ="0.55"
                initial        ={{ pathLength: 0 }}
                whileInView    ={{ pathLength: 1 }}
                viewport       ={__viewport}
                transition     ={{ delay: 0.6, duration: 1.6, ease: __ease_out_expo }}
              />

              {/* - inner CRISP stroke (thinner, no filter). same path, draws in sync with the glow.  - */}
              <motion.path
                d              ={__chart_curve}
                fill           ="none"
                stroke         ="#3ddc97"
                strokeWidth    ="2"
                strokeLinecap  ="round"
                strokeLinejoin ="round"
                vectorEffect   ="non-scaling-stroke"
                initial        ={{ pathLength: 0 }}
                whileInView    ={{ pathLength: 1 }}
                viewport       ={__viewport}
                transition     ={{ delay: 0.6, duration: 1.6, ease: __ease_out_expo }}
              />

            </svg>

            {/* - endpoint dot + halo ring. rendered as plain HTML (NOT inside the SVG) because the   - */}
            {/* -  SVG uses preserveAspectRatio="none" which distorts <circle> into ellipses under any  - */}
            {/* -  non-square aspect. positioning matches the curve's clamped endpoint (1188/1200 → 99%,  - */}
            {/* -  30/360 → 8.33%) so the dot sits inside the wrapper bounds → no clip from section's     - */}
            {/* -  overflow-hidden on narrow viewports.                                                    - */}
            <div
              className ="pointer-events-none absolute size-2 -translate-x-1/2 -translate-y-1/2"
              style     ={{ left: '99%', top: '8.33%' }}
            >
              <motion.div
                className   ="relative size-full"
                initial     ={{ scale: 0, opacity: 0 }}
                whileInView ={{ scale: 1, opacity: 1 }}
                viewport    ={__viewport}
                transition  ={{ delay: 2.2, type: 'spring', stiffness: 220, damping: 14 }}
              >
                {/* halo ring — 18px diameter, centered on the 8px dot via -inset-1.25 (= 5px). */}
                <div className="absolute -inset-1.25 rounded-full border border-[#3ddc97]/35" />
                {/* solid dot fills the wrapper exactly, with a soft emerald glow. */}
                <div
                  className ="absolute inset-0 rounded-full bg-[#3ddc97]"
                  style     ={{ boxShadow: '0 0 10px 2px rgba(61, 220, 151, 0.5)' }}
                />
              </motion.div>
            </div>

          </div>

        </div>

        {/* - x-axis labels, mounted under the chart, mapped to the viewBox's left / mid / right. - */}
        <motion.div
          initial     ={{ opacity: 0 }}
          whileInView ={{ opacity: 1 }}
          viewport    ={__viewport}
          transition  ={{ delay: 1.8, duration: 0.5, ease: __ease_out_expo }}
          className   ="mt-3 flex justify-between text-[11px] text-white/35 sm:text-xs"
        >
          {axis.map(label => <span key={label}>{label}</span>)}
        </motion.div>

        {/* !!! 4-UP STATS GRID !!! */}

        <div className="mt-14 grid grid-cols-2 gap-x-6 gap-y-8 border-t border-white/6 pt-8 sm:mt-20 sm:grid-cols-4 sm:gap-x-8 lg:mt-24">
          {stats.map((stat: MarketingAnalyticsStat, idx: number) => (
            <motion.div
              key         ={stat.label}
              initial     ={{ opacity: 0, y: 14, filter: 'blur(3px)' }}
              whileInView ={{ opacity: 1, y: 0,  filter: 'blur(0px)' }}
              viewport    ={__viewport}
              transition  ={{ delay: 1.05 + idx * 0.14, duration: 0.8, ease: __ease_out_expo }}
              className   ={cn(
                'flex flex-col gap-1.5',
                // - mobile (2 cols): right column items get a left divider centered in the gap. - \\
                (idx === 1 || idx === 3) && '-ml-3 border-l border-white/15 pl-3 sm:-ml-4 sm:pl-4',
                // - desktop (4 cols): idx 2 is mobile col 1 but desktop col 3 — divider only at sm+. - \\
                idx === 2 && 'sm:-ml-4 sm:border-l sm:border-white/15 sm:pl-4',
              )}
            >
              <span className="text-[12px] text-white/40 sm:text-[12.5px]">{stat.label}</span>
              {stat.kind === 'platforms' ? (
                <span className="mt-1 flex items-center gap-3 text-white/85" aria-label="Windows, Apple, macOS, Android">
                  <WindowsIcon className="size-[18px]" />
                  <AppleIcon   className="size-[18px]" />
                  <MacosIcon   className="size-[18px]" />
                  <AndroidIcon className="size-[19px]" />
                </span>
              ) : stat.kind === 'logos' && stat.icons ? (
                <StatLogoRow icons={stat.icons} shape="tile" framed={stat.framed ?? true} />
              ) : stat.kind === 'flags' && stat.icons ? (
                <StatLogoRow icons={stat.icons} shape="circle" framed />
              ) : (
                <span
                  className ={cn('text-xl sm:text-2xl', stat.color_class)}
                  style     ={{ letterSpacing: '-0.4px' }}
                >
                  {stat.value}
                </span>
              )}
            </motion.div>
          ))}
        </div>

      </div>

    </section>
  )

}
