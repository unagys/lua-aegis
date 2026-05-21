'use client'

import { type PropsWithChildren, useRef }       from 'react'
import { motion, useScroll, useTransform }      from 'motion/react'

// - scroll-linked wrappers that produce a cinematic stack-swap between two stacked marketing       - \\
// -  sections. as scroll progresses through the transition zone:                                    - \\
// -   - the OUTGOING section drifts DOWN (positive y translate) far behind the page-scroll, tilts   - \\
// -     forward (-rotateX) like the top edge is falling away from camera, scales down hard, blurs   - \\
// -     out, and dims via brightness so the section feels like it's receding through dark.            - \\
// -   - the INCOMING section rises UP from far below at full scroll speed AND is stacked on a higher   - \\
// -     z-layer, tilted backward at first (+rotateX) so it reads as lifting toward camera, brightens   - \\
// -     from near-black, and resolves blur as it locks into place.                                     - \\
// -                                                                                                  - \\
// - usage in landing/page.tsx:                                                                       - \\
// -   <ScrollExitWrapper><MarketingAnalyticsSection /></ScrollExitWrapper>                            - \\
// -   <ScrollEnterWrapper><MarketingPricingSection /></ScrollEnterWrapper>                            - \\
// -                                                                                                  - \\
// - performance note: this configuration trades raw smoothness for cinematic weight. scroll-linked    - \\
// -  filter: blur() + brightness() + 3D rotation are all GPU ops and CAN cause minor jank on mid-tier  - \\
// -  devices. willChange is hinted up front so the browser promotes the layer once instead of every     - \\
// -  frame, and transformPerspective is set on the wrapper so rotateX produces real depth.              - \\

/**
 * @description scroll-linked exit wrapper for an OUTGOING marketing section. drifts the section
 * down, scales it away, tilts the top edge forward (rotateX-), blurs and dims via brightness so it
 * recedes through dark as the user scrolls past.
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

  // - cinematic exit: heavier drift, deeper scale, harsher blur, real darkening via brightness, and  - \\
  // -  a forward pitch (top edge falls away). filter combines blur + brightness in a single string so  - \\
  // -  the browser only re-evaluates one filter property per frame.                                    - \\
  const y          = useTransform(scrollYProgress, [0,    1   ], [0, 360  ])
  const opacity    = useTransform(scrollYProgress, [0.25, 0.95], [1, 0.05 ])
  const scale      = useTransform(scrollYProgress, [0,    1   ], [1, 0.82 ])
  const rotate_x   = useTransform(scrollYProgress, [0,    1   ], [0, -10  ])
  const filter     = useTransform(
    scrollYProgress,
    [0,                              0.5,                                1                                ],
    ['blur(0px) brightness(1)',      'blur(6px) brightness(0.7)',        'blur(16px) brightness(0.35)'    ],
  )

  return (
    <motion.div
      ref       ={ref}
      style     ={{
        opacity,
        scale,
        y,
        rotateX             : rotate_x,
        filter,
        transformPerspective: 1600,
        transformOrigin     : '50% 0%',
        willChange          : 'transform, opacity, filter',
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
 * below tilted backward (rotateX+), with deep blur + low brightness, then resolves into place.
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

  // - cinematic entry: starts farther below, deeper blur, smaller scale, dimmer brightness, tilted   - \\
  // -  back so it rises toward camera. resolves by 0.55 so the locked-in state is reached before the  - \\
  // -  user finishes their scroll, leaving the section cleanly readable while still scrolling within. - \\
  const opacity   = useTransform(scrollYProgress, [0,    0.55], [0.1,  1])
  const scale     = useTransform(scrollYProgress, [0,    0.55], [0.84, 1])
  const y         = useTransform(scrollYProgress, [0,    0.55], [220,  0])
  const rotate_x  = useTransform(scrollYProgress, [0,    0.55], [12,   0])
  const filter    = useTransform(
    scrollYProgress,
    [0,                                  0.3,                              0.55                          ],
    ['blur(28px) brightness(0.45)',      'blur(10px) brightness(0.75)',    'blur(0px) brightness(1)'     ],
  )

  return (
    <motion.div
      ref       ={ref}
      style     ={{
        opacity,
        scale,
        y,
        rotateX             : rotate_x,
        filter,
        transformPerspective: 1600,
        transformOrigin     : '50% 100%',
        willChange          : 'transform, opacity, filter',
      }}
      className ="relative z-10 bg-black will-change-transform"
    >
      {children}
    </motion.div>
  )

}
