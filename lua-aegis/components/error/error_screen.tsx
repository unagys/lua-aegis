'use client'

import Link            from 'next/link'
import { ArrowRight }   from '@solar-icons/react'
import type { ReactNode } from 'react'

interface error_screen_props {
  code      : string
  lines     : string[]
  home_href ?: string
  children ?: ReactNode   // - extra action(s), e.g. a retry button on error boundaries - \\
}

/**
 * @description Full-screen minimalist error surface (404 / 403 / 500 / etc). Stark black overlay
 *   with a large gradient numeral, muted copy, and a magnetic "go back home" link.
 *   No hooks → server-compatible, so it renders in not-found.tsx and inside client error boundaries.
 * @param {error_screen_props} props - status code, copy lines, optional home href + extra actions
 * @returns {JSX.Element} the rendered error screen
 */
export function ErrorScreen({ code, lines, home_href = '/', children }: error_screen_props) {

  return (
    <div className="fixed inset-0 z-[9999] overflow-hidden bg-black text-white">
      {/* - faint radial depth anchored bottom-left, behind the copy. never intercepts clicks. - */}
      <div
        aria-hidden="true"
        className  ="pointer-events-none absolute inset-0"
        style      ={{ background: 'radial-gradient(ellipse 60% 50% at 15% 85%, rgba(255,255,255,0.06) 0%, transparent 60%)' }}
      />

      <div className="relative flex min-h-[100dvh] w-full items-center px-6">
        <div className="ml-[8%] max-w-xl sm:ml-[18%]">

          {/* - code - \\ */}
          <p
            className="err-rise mb-6 bg-gradient-to-b from-white to-white/40 bg-clip-text font-semibold leading-none tracking-tight text-transparent"
            style    ={{ fontSize: 'clamp(64px, 12vw, 112px)', animationDelay: '0ms' }}
          >
            {code}
          </p>

          {/* - copy - \\ */}
          <div className="mb-9 space-y-1">
            {lines.map((line, i) => (
              <p
                key      ={i}
                className="err-rise text-[15px] leading-relaxed text-[#9a9a9a]"
                style    ={{ animationDelay: `${120 + i * 50}ms` }}
              >
                {line}
              </p>
            ))}
          </div>

          {/* - actions - \\ */}
          <div className="err-rise flex flex-wrap items-center gap-x-7 gap-y-3" style={{ animationDelay: `${200 + lines.length * 50}ms` }}>
            <Link href={home_href} className="group inline-flex items-center gap-3">
              <span className="text-[15px] text-white/80 transition-colors duration-300 group-hover:text-white">Go back home</span>
              <span className="grid h-8 w-8 place-items-center rounded-full bg-white/[0.06] ring-1 ring-white/10 transition-all duration-500 ease-[cubic-bezier(0.32,0.72,0,1)] group-hover:bg-white/[0.12] group-active:scale-95">
                <ArrowRight size={15} weight="Linear" className="text-white/90 transition-transform duration-500 ease-[cubic-bezier(0.32,0.72,0,1)] group-hover:translate-x-0.5" />
              </span>
            </Link>
            {children}
          </div>

        </div>
      </div>
    </div>
  )

}
