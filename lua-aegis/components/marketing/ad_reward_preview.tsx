'use client'

// - marketing Ad Reward composite — LIVE (not an image). the three real surfaces sit in a FIXED layout - \\
// -  matching the user's design (ad-reward page center-back, issued-key panel front-left, Edit Reward    - \\
// -  access modal front-right, both overlapping + bleeding the edges). the ONLY animation is which card  - \\
// -  is brought to the FRONT, staged as an OPEN BOOK: both cards hinge on one spine drawn through the    - \\
// -  seam they already overlap on, so the front leaf turns up to face the reader while the other lays    - \\
// -  back into the spread. dark-locked + non-interactive (`inert`). client-only (ssr:false) +            - \\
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

// - dwell on each front leaf before the next one turns forward. matched to the sibling decks so the - \\
// -  monetisation cluster reads at one tempo, and long enough for the heavier spring below to settle. - \\
const __dwell_ms = 3200

// - the stacking swap lands once the leaves have begun to part, so the one turning forward emerges - \\
// -  from the spine instead of blinking on top of a card it still fully covers.                     - \\
const __z_swap_ms = 260

// - book geometry, in canvas units. the two cards are the leaves of an open book. both hinge on ONE - \\
// -  spine laid through the seam where they already overlap, so the swap reads as a page being       - \\
// -  turned rather than two flat panels sliding past each other.                                     - \\
const __spine_x     = 1060
const __perspective = 2100

// - how far the front leaf comes off the spread, and how far the resting one sinks back into it. - \\
const __leaf_lift_z = 64
const __leaf_rest_z = -52

// - depth cue for the leaf laid back. opacity only: scaling a card that overlaps another is what - \\
// -  reads as growing THROUGH it, which is exactly what the turn replaces.                       - \\
const __rest_opacity = 0.66

// - one spring across rotateY / z / x so the leaf turns, rises and settles as a single weighted - \\
// -  motion. heavier than a flat slide because a page has mass.                                  - \\
const __leaf_spring = { type: 'spring', stiffness: 58, damping: 21, mass: 1.15 } as const
const __ease_soft   : [number, number, number, number] = [0.32, 0.72, 0, 1]

const __shadow = '0 28px 80px -28px rgba(0,0,0,0.72), 0 0 1px rgba(255,255,255,0.05)'

// - TWO cards now: the ad-reward page (which cycles its OWN states, incl. the issued-key view, so it's - \\
// -  no longer a separate card) + the Edit Reward access modal. x/y/w/h are FIXED (the reference layout). - \\
// -  rest_z is the default stacking; the active card lifts to z 50. on-top cycles page ↔ modal. rest_deg - \\
// -  is how far the leaf lays back when it is not the front one, signed so each turns AWAY from the      - \\
// -  reader about the shared spine.                                                                      - \\
const __layout = [
  { key: 'page'  as const, rest_z: 10, x:  85, y:  10, w: 1090, h: 760, framed: true,  slide_x: -72, rest_deg: -20 },
  { key: 'modal' as const, rest_z: 20, x: 945, y: 234, w: 560,  h: 0,   framed: false, slide_x:  44, rest_deg:  20 },
]

/**
 * @description fixed-layout deck of the ad-reward surfaces staged as an open book; `__front` advances
 *   on an interval and the matching card turns up on the shared spine to face the reader (rotateY +
 *   translateZ) while the other lays back into the spread. non-interactive showcase.
 * @returns {JSX.Element}
 */
export default function AdRewardPreview() {

  const __outer_ref            = useRef<HTMLDivElement>(null)
  const [__scale, __set_scale] = useState(0)
  const __reduce               = useReducedMotion()
  const [__front, __set_front] = useState(0)

  // - stacking order trails `__front`, so z never flips while the cards still fully overlap. - \\
  const [__z_front, __set_z_front] = useState(0)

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

  // - land the stacking swap after the turn has opened the spine. immediate under reduced motion. - \\
  useEffect(() => {

    if (__reduce) { __set_z_front(__front); return }
    const __id = setTimeout(() => __set_z_front(__front), __z_swap_ms)
    return () => clearTimeout(__id)

  }, [__front, __reduce])

  // - floor the first paint (before measurement) so it doesn't flash at 0 height / scale(0). - \\
  const __s = __scale || 0.0001

  return (
    <div
      ref       ={__outer_ref}
      className ="pointer-events-none relative w-full select-none aspect-[1480/856]"
      inert
    >
      <div className="absolute left-0 top-0 origin-top-left" style={{ width: __canvas_w, transform: `scale(${__s})` }}>
        {/* - perspective here, but transform-style stays flat on purpose: preserve-3d would hand - \\ */}
        {/* -  sibling paint order to the browser's 3d sorter and drop the deferred z swap below.  - \\ */}
        <div className="relative" style={{ width: __canvas_w, height: __canvas_h, perspective: __perspective }}>

          {__layout.map((card, i) => {

            const active = i === __front
            const lifted = i === __z_front

            return (
              <motion.div
                key       ={card.key}
                className ="absolute will-change-transform"
                style     ={{
                  left           : card.x - __shift_x,
                  top            : card.y,
                  zIndex         : lifted ? 50 : card.rest_z,
                  transformOrigin: `${__spine_x - card.x}px center`,
                }}
                initial   ={false}
                animate   ={{
                  rotateY: active ? 0             : card.rest_deg,
                  z      : active ? __leaf_lift_z : __leaf_rest_z,
                  x      : active ? card.slide_x  : 0,
                  opacity: active ? 1             : __rest_opacity,
                }}
                transition={__reduce ? { duration: 0 } : {
                  rotateY: __leaf_spring,
                  z      : __leaf_spring,
                  x      : __leaf_spring,
                  opacity: { duration: 0.55, ease: __ease_soft },
                }}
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
