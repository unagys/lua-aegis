// - shared smooth-scroll plumbing for the marketing surface. the (marketing) layout mounts a single  - \\
// -  Lenis instance and exposes it on window.__lenis (see components/marketing/smooth_scroll_provider). - \\
// -  these helpers drive that instance when it's present and fall back to native scroll otherwise, and  - \\
// -  jump instantly under prefers-reduced-motion. shared by the navbar, the legal-page TOC, and the      - \\
// -  hash-on-arrival handler so all three scroll identically instead of carrying their own copy.          - \\

// - navbar clearance: sections settle just below the fixed marketing navbar (~88px). single source of  - \\
// -  truth for the offset, shared by every caller below. - \\
export const __nav_scroll_offset = -88

type lenis_window = Window & {
  __lenis?: { scrollTo: (t: number | HTMLElement, o?: { offset?: number, immediate?: boolean }) => void }
}

/**
 * @description whether the visitor has requested reduced motion.
 * @returns {boolean}
 */
function __prefers_reduced_motion(): boolean {

  return window.matchMedia('(prefers-reduced-motion: reduce)').matches

}

/**
 * @description smooth-scroll the marketing surface to the very top, via Lenis when it's mounted.
 *   honors reduced-motion by jumping instantly.
 * @returns {void}
 */
export function scroll_to_top(): void {

  const lenis  = (window as lenis_window).__lenis
  const reduce = __prefers_reduced_motion()

  if (lenis) lenis.scrollTo(0, { immediate: reduce })
  else       window.scrollTo({ top: 0, behavior: reduce ? 'auto' : 'smooth' })

}

/**
 * @description smooth-scroll to a section by element id, offset to clear the fixed navbar. no-op when
 *   the element isn't on the current page. honors reduced-motion by jumping instantly.
 * @param {string} id - target element id
 * @returns {void}
 */
export function scroll_to_section(id: string): void {

  const el = document.getElementById(id)
  if (!el) return

  const lenis  = (window as lenis_window).__lenis
  const reduce = __prefers_reduced_motion()

  if (lenis) lenis.scrollTo(el, { offset: __nav_scroll_offset, immediate: reduce })
  else       el.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' })

}
