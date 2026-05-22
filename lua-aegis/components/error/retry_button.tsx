'use client'

import { Refresh } from '@solar-icons/react'

interface retry_button_props {
  on_retry: () => void
}

/**
 * @description Magnetic "try again" action for error boundaries — matches the home link's island
 *   styling (text + nested circular icon) but spins the refresh glyph on hover. Client-only.
 * @param {retry_button_props} props - on_retry callback (Next.js error-boundary reset)
 * @returns {JSX.Element} the rendered retry button
 */
export function RetryButton({ on_retry }: retry_button_props) {

  return (
    <button type="button" onClick={on_retry} className="group inline-flex items-center gap-3">
      <span className="text-[15px] text-white/80 transition-colors duration-300 group-hover:text-white">Try again</span>
      <span className="grid h-8 w-8 place-items-center rounded-full bg-white/[0.06] ring-1 ring-white/10 transition-all duration-500 ease-[cubic-bezier(0.32,0.72,0,1)] group-hover:bg-white/[0.12] group-active:scale-95">
        <Refresh size={14} weight="Linear" className="text-white/90 transition-transform duration-700 ease-[cubic-bezier(0.32,0.72,0,1)] group-hover:rotate-180" />
      </span>
    </button>
  )

}
