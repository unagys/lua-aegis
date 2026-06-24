'use client'

// - marketing Ad Reward composite — LIVE (not an image). the three real surfaces sit in a FIXED layout - \\
// -  matching the user's design (ad-reward page center-back, issued-key panel front-left, Edit Reward    - \\
// -  access modal front-right, both overlapping + bleeding the edges). nothing moves and nothing dims —  - \\
// -  the ONLY animation is which card is brought to the FRONT, cycling page → modal → issued, each       - \\
// -  lifting on top of the others. dark-locked + non-interactive (`inert`). client-only (ssr:false) +    - \\
// -  scaled to fit the section width.                                                                    - \\
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { motion, useReducedMotion }     from 'motion/react'
import { AdRewardPreviewPage }          from '@/components/marketing/ad_reward_preview_page'
import { AdRewardPreviewModal }         from '@/components/marketing/ad_reward_preview_modal'

// - fixed design canvas (ratios taken from the user's reference); the whole deck scales by (frame / w). - \\
const __canvas_w = 1480
const __canvas_h = 920
// - fit the whole deck INSIDE the frame with margin to spare so the modal on the right is never clipped. - \\
const __bleed    = 0.93
// - nudge the whole deck left ("aga ke kiri") INSIDE the full-width frame (so the headline's mask stays - \\
// -  anchored to the frame's top-right, not to the shifted deck).                                       - \\
const __shift_x  = 70

// - dwell on each front card before the next lifts forward. - \\
const __dwell_ms = 2600

const __shadow = '0 28px 80px -28px rgba(0,0,0,0.72), 0 0 1px rgba(255,255,255,0.05)'

// - TWO cards now: the ad-reward page (which cycles its OWN states, incl. the issued-key view, so it's - \\
// -  no longer a separate card) + the Edit Reward access modal. x/y/w/h are FIXED (the reference layout). - \\
// -  rest_z is the default stacking; the active card lifts to z 50. on-top cycles page ↔ modal.          - \\
const __layout = [
  { key: 'page'  as const, rest_z: 10, x:  85, y:  10, w: 1090, h: 760, framed: true  },
  { key: 'modal' as const, rest_z: 20, x: 945, y: 234, w: 560,  h: 0,   framed: false },
]

/**
 * @description fixed-layout deck of the three ad-reward surfaces; `__front` advances on an interval and
 *   the matching card lifts to the front (scale + z) while everything else stays exactly in place.
 *   non-interactive showcase.
 * @returns {JSX.Element}
 */
export default function AdRewardPreview() {

  const __outer_ref            = useRef<HTMLDivElement>(null)
  const [__scale, __set_scale] = useState(0)
  const __reduce               = useReducedMotion()
  const [__front, __set_front] = useState(0)

  // - rendered once each (stable refs → no remount as the front cycles). the page self-cycles its states. - \\
  const __nodes = useMemo(() => ({
    page : <AdRewardPreviewPage />,
    modal: <AdRewardPreviewModal />,
  }), [])

  // - useLayoutEffect: set the real scale BEFORE first paint so the scale-driven height never flashes. - \\
  useLayoutEffect(() => {

    const __measure = () => {
      // - measure the PARENT (the section's constrained max-w-5xl container), not the composite's own  - \\
      // -  box, and hard-cap it — so a transient over-wide read during the dynamic mount can't briefly  - \\
      // -  render the deck huge and push the modal off the frame.                                       - \\
      const __el = __outer_ref.current
      const __w  = __el?.parentElement?.clientWidth ?? __el?.clientWidth ?? __canvas_w
      __set_scale((Math.min(__w, 1024) * __bleed) / __canvas_w)
    }
    __measure()
    if (typeof ResizeObserver === 'undefined') return

    const __ro = new ResizeObserver(__measure)
    if (__outer_ref.current) __ro.observe(__outer_ref.current)
    return () => __ro.disconnect()

  }, [])

  // - advance the front card. paused under reduced-motion (the page stays front). - \\
  useEffect(() => {

    if (__reduce) return
    const __id = setInterval(() => __set_front(f => (f + 1) % __layout.length), __dwell_ms)
    return () => clearInterval(__id)

  }, [__reduce])

  // - floor the first paint (before measurement) so it doesn't flash at 0 height / scale(0). - \\
  const __s = __scale || 0.0001

  return (
    <div
      ref       ={__outer_ref}
      className ="pointer-events-none relative w-full select-none aspect-[1480/856]"
      inert
    >
      <div className="absolute left-0 top-0 origin-top-left" style={{ width: __canvas_w, transform: `scale(${__s})` }}>
        <div className="relative" style={{ width: __canvas_w, height: __canvas_h }}>

          {__layout.map((card, i) => {

            const active = i === __front

            return (
              <motion.div
                key       ={card.key}
                className ="absolute"
                style     ={{ left: card.x - __shift_x, top: card.y, zIndex: active ? 50 : card.rest_z, transformOrigin: 'center' }}
                initial   ={false}
                animate   ={{ scale: active ? 1.04 : 1 }}
                transition={__reduce ? { duration: 0 } : { type: 'spring', stiffness: 130, damping: 18, mass: 0.8 }}
              >
                {card.framed ? (
                  <div
                    className="overflow-hidden rounded-[34px] ring-1 ring-white/10"
                    style    ={{ width: card.w, height: card.h, boxShadow: __shadow }}
                  >
                    {__nodes[card.key]}
                  </div>
                ) : (
                  __nodes[card.key]
                )}
              </motion.div>
            )
          })}

        </div>
      </div>
    </div>
  )

}
