'use client'

import { type PropsWithChildren, useRef }       from 'react'
import { motion, useScroll, useTransform }      from 'motion/react'

// - scroll-linked wrappers that produce a cinematic stack-swap between two stacked marketing       - \\
// -  sections. as scroll progresses through the transition zone:                                    - \\
// -   - the OUTGOING section drifts DOWN (positive y translate) far behind the page-scroll, tilts   - \\
// -     forward (-rotateX) like the top edge is falling away from camera, scales down hard, and     - \\
// -     fades so the section feels like it's receding through dark.                                   - \\
// -   - the INCOMING section rises UP from far below at full scroll speed AND is stacked on a higher   - \\
// -     z-layer, tilted backward at first (+rotateX) so it reads as lifting toward camera, and lifts   - \\
// -     out of near-black as it locks into place.                                                      - \\
// -                                                                                                  - \\
// - usage in landing/page.tsx:                                                                       - \\
// -   <ScrollExitWrapper><MarketingAnalyticsSection /></ScrollExitWrapper>                            - \\
// -   <ScrollEnterWrapper><MarketingPricingSection /></ScrollEnterWrapper>                            - \\
// -                                                                                                  - \\
// - PERF: these wrappers animate transform + opacity only. a scroll-linked `filter` re-rasterizes the - \\
// -  whole section every frame — measured, it alone accounted for ~100ms of p95 scroll frame time on   - \\
// -  a 4x-throttled cpu. the page sits on pure black, so fading opacity is visually equivalent to the  - \\
// -  old brightness ramp and costs nothing on the compositor. willChange is hinted up front so the     - \\
// -  layer is promoted once, and transformPerspective is set so rotateX produces real depth.            - \\

/**
 * @description scroll-linked exit wrapper for an OUTGOING marketing section. drifts the section
 * down, scales it away, tilts the top edge forward (rotateX-), and fades it out so it recedes
 * through dark as the user scrolls past.
 * @returns {JSX.Element}
 */
export function ScrollExitWrapper({ children }: PropsWithChildren) {

  const ref = useRef<HTMLDivElement>(null)

  // - 0 → section's bottom touches viewport bottom (user just finished reading).                  - \\
  // - 1 → section's bottom touches viewport top (fully scrolled past).                              - \\
  const { scrollYProgress } = useScroll({
    target: ref,
    offset: ['end end', 'end start'],
  })

  // - cinematic exit: heavier drift, deeper scale, a forward pitch (top edge falls away), and a fade - \\
  // -  that bottoms out near zero — over the black page that reads as receding into the dark.          - \\
  const y          = useTransform(scrollYProgress, [0,    1   ], [0, 360  ])
  const opacity    = useTransform(scrollYProgress, [0.25, 0.95], [1, 0.05 ])
  const scale      = useTransform(scrollYProgress, [0,    1   ], [1, 0.82 ])
  const rotate_x   = useTransform(scrollYProgress, [0,    1   ], [0, -10  ])

  return (
    <motion.div
      ref       ={ref}
      style     ={{
        opacity,
        scale,
        y,
        rotateX             : rotate_x,
        transformPerspective: 1600,
        transformOrigin     : '50% 0%',
        willChange          : 'transform, opacity',
      }}
      className ="relative z-0 will-change-transform"
    >
      {children}
    </motion.div>
  )

}

/**
 * @description scroll-linked entry wrapper for an INCOMING marketing section. stacked on a higher
 * z-layer than the exit wrapper so it visually slides OVER the receding section. rises from far
 * below tilted backward (rotateX+) out of near-black, then resolves into place.
 * @returns {JSX.Element}
 */
export function ScrollEnterWrapper({ children }: PropsWithChildren) {

  const ref = useRef<HTMLDivElement>(null)

  // - 0 → section's top touches viewport bottom (just appearing).                                  - \\
  // - 1 → section's top touches viewport top (fully anchored).                                      - \\
  const { scrollYProgress } = useScroll({
    target: ref,
    offset: ['start end', 'start start'],
  })

  // - cinematic entry: starts farther below, smaller scale, near-invisible against the black page,   - \\
  // -  tilted back so it rises toward camera. resolves by 0.55 so the locked-in state is reached      - \\
  // -  before the user finishes their scroll, leaving the section readable while still scrolling in.  - \\
  const opacity   = useTransform(scrollYProgress, [0,    0.55], [0.1,  1])
  const scale     = useTransform(scrollYProgress, [0,    0.55], [0.84, 1])
  const y         = useTransform(scrollYProgress, [0,    0.55], [220,  0])
  const rotate_x  = useTransform(scrollYProgress, [0,    0.55], [12,   0])

  return (
    <motion.div
      ref       ={ref}
      style     ={{
        opacity,
        scale,
        y,
        rotateX             : rotate_x,
        transformPerspective: 1600,
        transformOrigin     : '50% 100%',
        willChange          : 'transform, opacity',
      }}
      className ="relative z-10 bg-black will-change-transform"
    >
      {children}
    </motion.div>
  )

}
