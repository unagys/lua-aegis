'use client'

import { useEffect, type PropsWithChildren } from 'react'
import Lenis                                 from 'lenis'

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

  useEffect(() => {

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

  return <>{children}</>

}
