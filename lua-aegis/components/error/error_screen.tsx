'use client'

import Link                 from 'next/link'
import type { ReactNode }   from 'react'
import { ArrowRight }       from '@solar-icons/react'
import { BorderBeam }       from 'border-beam'

interface error_screen_props {
  code      : string
  lines     : string[]
  home_href ?: string
  children ?: ReactNode   // - extra action(s), e.g. a retry button on error boundaries - \\
}

// - per-code headline. unknown codes fall back to the playful "Oops!". - \\
const __headlines: Record<string, string> = {
  '404': 'Oops!',
  '403': 'Hold up',
  '500': 'Something broke',
}

/**
 * @description Full-screen error surface: dark backdrop with a centered, minimal stack — a playful
 *   headline, the per-code copy lines, and the actions. Shared by 404 / 403 / 500; the code only changes
 *   the headline + copy. Client component, so it renders in not-found.tsx and inside error boundaries.
 * @param {error_screen_props} props - status code, copy lines, optional home href + extra actions
 * @returns {JSX.Element} the rendered error screen
 */
export function ErrorScreen({ code, lines, home_href = '/', children }: error_screen_props) {

  const headline        = __headlines[code] ?? 'Oops!'
  const [lead, ...rest] = lines.filter(Boolean)

  return (
    <div className="fixed inset-0 z-[9999] overflow-y-auto bg-[#0b0b0d] text-white">

      <div className="relative mx-auto flex min-h-[100dvh] w-full max-w-[1100px] flex-col items-start justify-center px-8 text-left sm:px-12 lg:px-16">

        <div className="max-w-xl">

        <h1
          className="err-rise text-6xl font-normal tracking-tight text-white sm:text-7xl"
          style    ={{ animationDelay: '60ms', letterSpacing: '-0.02em' }}
        >
          {headline}
        </h1>

        {lead && (
          <p
            className="err-rise mt-6 text-2xl font-normal leading-snug text-white/85 sm:text-3xl"
            style    ={{ animationDelay: '130ms', letterSpacing: '-0.01em' }}
          >
            {lead}
          </p>
        )}

        {rest.length > 0 && (
          <div className="mt-4 space-y-1.5">
            {rest.map((line, i) => (
              <p
                key      ={i}
                className="err-rise text-[14px] leading-relaxed text-white/45"
                style    ={{ animationDelay: `${190 + i * 60}ms` }}
              >
                {line}
              </p>
            ))}
          </div>
        )}

        <div
          className="err-rise mt-9 flex flex-wrap items-center gap-3"
          style    ={{ animationDelay: `${260 + rest.length * 60}ms` }}
        >
          <BorderBeam size="pulse-inner" colorVariant="mono" strength={0.99} className="w-fit">
            <Link
              href     ={home_href}
              className="group inline-flex items-center justify-center gap-1.5 rounded-full bg-white/[0.02] px-5 py-2.5 text-[14px] text-white/90 transition-colors duration-300 hover:bg-white/[0.06] hover:text-white"
            >
              Take me home
              <ArrowRight size={15} color="currentColor" weight="Linear" className="transition-transform group-hover:translate-x-0.5" />
            </Link>
          </BorderBeam>
          {children}
        </div>

        </div>

      </div>
    </div>
  )

}
