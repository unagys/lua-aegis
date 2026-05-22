'use client'

import Link            from 'next/link'
import { ArrowRight }   from '@solar-icons/react'
import type { ReactNode } from 'react'

type error_tone = 'neutral' | 'danger' | 'warning'

// - status-dot accent per tone. copy stays muted; only the dot carries color. - \\
const __dot_color: Record<error_tone, string> = {
  neutral: 'bg-white/40',
  danger : 'bg-red-400',
  warning: 'bg-amber-400',
}

interface error_screen_props {
  code      : string
  label     : string
  lines     : string[]
  tone     ?: error_tone
  home_href ?: string
  children ?: ReactNode   // - extra action(s), e.g. a retry button on error boundaries - \\
}

/**
 * @description Full-screen minimalist error surface (404 / 403 / 500 / etc). Stark black overlay
 *   with an eyebrow tag, a large gradient numeral, muted copy, and a magnetic "go back home" link.
 *   No hooks → server-compatible, so it renders in not-found.tsx and inside client error boundaries.
 * @param {error_screen_props} props - status code, eyebrow label, copy lines, tone, optional actions
 * @returns {JSX.Element} the rendered error screen
 */
export function ErrorScreen({ code, label, lines, tone = 'neutral', home_href = '/', children }: error_screen_props) {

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

          {/* - eyebrow - \\ */}
          <div className="err-rise mb-7 inline-flex items-center gap-2 rounded-full border border-white/10 bg-white/[0.03] px-3 py-1" style={{ animationDelay: '0ms' }}>
            <span className={`h-1.5 w-1.5 rounded-full ${__dot_color[tone]}`} />
            <span className="text-[10px] font-medium uppercase tracking-[0.2em] text-white/50">{label}</span>
          </div>

          {/* - code - \\ */}
          <p
            className="err-rise mb-6 bg-gradient-to-b from-white to-white/40 bg-clip-text font-semibold leading-none tracking-tight text-transparent"
            style    ={{ fontSize: 'clamp(64px, 12vw, 112px)', animationDelay: '60ms' }}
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
