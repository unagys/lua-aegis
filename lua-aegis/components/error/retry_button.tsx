'use client'

interface retry_button_props {
  on_retry: () => void
}

/**
 * @description "Try again" action for error boundaries — outlined pill matching the "Take me home"
 *   button on the error screen. Client-only (drives the Next.js error-boundary reset).
 * @param {retry_button_props} props - on_retry callback (Next.js error-boundary reset)
 * @returns {JSX.Element} the rendered retry button
 */
export function RetryButton({ on_retry }: retry_button_props) {

  return (
    <button
      type     ="button"
      onClick  ={on_retry}
      className="inline-flex items-center justify-center rounded-full border border-white/12 bg-transparent px-5 py-2.5 text-[14px] text-white/70 transition-colors duration-300 hover:border-white/25 hover:bg-white/[0.04] hover:text-white"
    >
      Try again
    </button>
  )

}
