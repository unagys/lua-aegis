'use client'

import Link                 from 'next/link'
import type { ReactNode }   from 'react'

interface error_screen_props {
  code      : string
  lines     : string[]
  home_href ?: string
  children ?: ReactNode   // - extra action(s), e.g. a retry button on error boundaries - \\
}

// - iridescent rim gradient (orange → yellow → green → cyan → blue), left-to-right across the glyphs. - \\
/**
 * @description The status code rendered as a clean gray outlined numeral — upright glyphs, transparent
 *   fill, gray stroke, no extrusion and no color. One flat SVG (a single `<text>`), so it's effectively
 *   free to paint. No JS.
 * @param {{ code: string }} props - the status code to render (e.g. "404")
 * @returns {JSX.Element}
 */
function IsoNumber({ code }: { code: string }) {

  return (
    <svg
      viewBox            ="0 0 640 376"
      preserveAspectRatio="xMidYMid meet"
      role               ="img"
      aria-label         ={`Error ${code}`}
      className          ="h-auto w-full max-w-[clamp(280px,46vw,600px)] overflow-visible"
      style              ={{ fontFamily: 'var(--font-sans)', fontWeight: 800, fontSize: '232px', letterSpacing: '-0.02em' }}
    >
      <text
        x                ="320"
        y                ="188"
        textAnchor       ="middle"
        dominantBaseline ="central"
        fill             ="none"
        stroke           ="#6b6b73"
        strokeWidth      ={2}
        strokeLinejoin   ="round"
      >
        {code}
      </text>
    </svg>
  )

}

/**
 * @description Full-screen minimalist error surface (404 / 403 / 500 / etc): dark backdrop with a faint
 *   perspective grid, a large gray outlined numeral on the left, and copy + actions on the right. No
 *   hooks → server-compatible, so it renders in not-found.tsx and inside client error boundaries.
 * @param {error_screen_props} props - status code, copy lines, optional home href + extra actions
 * @returns {JSX.Element} the rendered error screen
 */
export function ErrorScreen({ code, lines, home_href = '/', children }: error_screen_props) {

  return (
    <div className="fixed inset-0 z-[9999] overflow-hidden bg-[#0a0a0b] text-white">

      {/* - faint isometric grid wash — barely-there triangular lines, masked to fade at the edges - */}
      <div
        aria-hidden="true"
        className  ="pointer-events-none absolute inset-0 opacity-[0.5]"
        style      ={{
          backgroundImage : 'linear-gradient(115deg, rgba(255,255,255,0.035) 1px, transparent 1px), linear-gradient(65deg, rgba(255,255,255,0.035) 1px, transparent 1px)',
          backgroundSize  : '92px 158px',
          maskImage       : 'radial-gradient(ellipse 90% 90% at 50% 45%, #000 20%, transparent 90%)',
          WebkitMaskImage : 'radial-gradient(ellipse 90% 90% at 50% 45%, #000 20%, transparent 90%)',
        }}
      />

      <div className="relative mx-auto flex min-h-[100dvh] w-full max-w-[1240px] flex-col items-center justify-center gap-8 px-6 lg:flex-row lg:gap-4 lg:px-12">

        {/* - ISO NUMBER — left half on desktop, top on mobile. static (no entrance filter) so the big - \\ */}
        {/* - SVG never triggers a blur repaint - \\ */}
        <div className="flex w-full justify-center lg:w-[56%] lg:justify-start">
          <IsoNumber code={code} />
        </div>

        {/* - COPY + ACTIONS — right half - \\ */}
        <div className="w-full max-w-md lg:w-[44%]">

          <div className="mb-8 space-y-4">
            {lines.filter(Boolean).map((line, i) => (
              <p
                key      ={i}
                className="err-rise text-[16px] leading-relaxed text-white/70 sm:text-[17px]"
                style    ={{ animationDelay: `${120 + i * 60}ms` }}
              >
                {line}
              </p>
            ))}
          </div>

          {/* - actions — outlined buttons, cursor-style - \\ */}
          <div className="err-rise flex flex-wrap items-center gap-3" style={{ animationDelay: `${220 + lines.length * 60}ms` }}>
            <Link
              href     ={home_href}
              className="inline-flex items-center justify-center rounded-lg border border-white/12 bg-white/[0.02] px-5 py-2.5 text-[14px] text-white/90 transition-colors duration-300 hover:border-white/25 hover:bg-white/[0.06] hover:text-white"
            >
              Take me home
            </Link>
            {children}
          </div>

        </div>

      </div>
    </div>
  )

}
