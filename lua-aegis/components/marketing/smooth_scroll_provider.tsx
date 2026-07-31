'use client'

import { useEffect, type PropsWithChildren } from 'react'
import { usePathname }                       from 'next/navigation'
import Lenis                                 from 'lenis'
import { scroll_to_section }                 from '@/lib/marketing_scroll'

// - smooth-scroll provider for the marketing surface. wraps children with a Lenis-driven scroll    - \\
// -  loop so wheel + trackpad input is interpolated frame-by-frame instead of stepping through the   - \\
// -  browser's native discrete events. this matters for the analytics → pricing parallax: useScroll  - \\
// -  reads scrollY on every frame, so a smoothed scrollY produces fluid scale/y/blur transitions     - \\
// -  rather than steppy jumps.                                                                        - \\
// -                                                                                                   - \\
// - mounted only inside (marketing)/layout.tsx so the dashboard / settings / auth surfaces keep       - \\
// -  native scroll behavior — smooth-scroll on a long-scrolling app dashboard tends to feel laggy.    - \\

/**
 * @description initializes a Lenis smooth-scroll loop scoped to the wrapped subtree
 * @returns {JSX.Element}
 */
export function SmoothScrollProvider({ children }: PropsWithChildren) {

  const pathname = usePathname()

  useEffect(() => {

    // - reduced motion means no interpolated scroll at all: skipping the instance also stops the - \\
    // -  permanent raf loop. the helpers in lib/marketing_scroll already fall back to native      - \\
    // -  scrolling whenever window.__lenis is absent, so anchors keep working.                    - \\
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return

    const lenis = new Lenis({
      duration       : 1.2,
      easing         : (t: number) => Math.min(1, 1.001 - Math.pow(2, -10 * t)),
      smoothWheel    : true,
      wheelMultiplier: 1,
      touchMultiplier: 1.5,
    })

    // - expose the instance so the marketing navbar can drive smooth anchor scrolls through Lenis - \\
    // - rather than native scroll (which would fight Lenis's raf loop). cleared on unmount.         - \\
    ;(window as Window & { __lenis?: Lenis }).__lenis = lenis

    let raf_id = 0

    const raf_loop = (time: number) => {

      lenis.raf(time)
      raf_id = requestAnimationFrame(raf_loop)

    }

    raf_id = requestAnimationFrame(raf_loop)

    return () => {

      cancelAnimationFrame(raf_id)
      lenis.destroy()
      delete (window as Window & { __lenis?: Lenis }).__lenis

    }

  }, [])

  // - honor a `#section` hash on the landing page — covers both a hard load of `/#pricing` and a    - \\
  // -  client-side nav here from another marketing page (e.g. the navbar's Pricing link on /terms).   - \\
  // -  Lenis owns scroll, so we drive it through Lenis once the section is laid out rather than let    - \\
  // -  the browser's native hash jump fight the raf loop. keyed on pathname so it re-runs per nav.     - \\
  useEffect(() => {

    if (pathname !== '/') return

    const hash = window.location.hash.slice(1)
    if (!hash) return

    // - two frames: let the landing sections paint and Lenis recompute its limits (the previous page - \\
    // -  may have been far shorter) before scrolling, so the target isn't clamped to a stale max.     - \\
    let raf_inner = 0
    const raf_outer = requestAnimationFrame(() => {

      raf_inner = requestAnimationFrame(() => {

        // - refresh Lenis limits first: the previous page may have been far shorter, so a stale max   - \\
        // -  would clamp the scroll short. then delegate to the shared section-scroll helper.          - \\
        ;(window as Window & { __lenis?: Lenis }).__lenis?.resize()
        scroll_to_section(hash)

      })

    })

    return () => {

      cancelAnimationFrame(raf_outer)
      cancelAnimationFrame(raf_inner)

    }

  }, [pathname])

  return <>{children}</>

}
