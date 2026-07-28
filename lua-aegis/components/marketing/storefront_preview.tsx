'use client'

// - marketing Storefront composite — LIVE (not an image), and deliberately STILL. four real surfaces  - \\
// -  sit in ONE fixed overlapping stack, copying the composition of the Users section's canvas: a big  - \\
// -  surface behind, with the smaller ones laid across it so they cascade rather than line up. the     - \\
// -  buyer checkout sits at the back, the owner's New product modal pins the TOP-RIGHT corner, and the - \\
// -  sales log plus payout panel overlap its bottom edge.                                              - \\
// - nothing here moves: no cycling, no page turn, no entrance. the reader is meant to read a still     - \\
// -  frame of the product. dark-locked + non-interactive (`inert`), scaled to fit the section width.   - \\
// -  shares its geometry with invite_preview.tsx — the two sections stack identically down the page.   - \\
import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { StorefrontPreviewPage }     from '@/components/marketing/storefront_preview_page'
import { StorefrontPreviewModal }    from '@/components/marketing/storefront_preview_modal'
import { StorefrontPreviewSales }    from '@/components/marketing/storefront_preview_sales'
import { StorefrontPreviewPayments } from '@/components/marketing/storefront_preview_payments'

// - fixed design canvas; the whole stack scales by (frame / w). - \\
const __canvas_w = 1480
// - 1227 is not a measurement of the stack — it is the value that makes this section render at exactly - \\
// -  the same height as the Users section ("Know your audience"), which is the visual reference for     - \\
// -  the whole cluster. the deck wrapper is `container + 6rem` = 1072px wide at lg, so the box is        - \\
// -  1227 * (1072/1480) = 889px, and 64 + 889 + 224 of padding = 1177px, the Users section's height.     - \\
// - the sales log's shadow now falls ~35px past this box, into the section's own pb — which is 224px,   - \\
// -  so it still lands on black inside this section and never touches the next one.                      - \\
const __canvas_h = 1227
// - the stack fills its frame edge to edge, exactly like the Users section's canvas image. - \\
const __bleed    = 1

// - sanity cap on the measured frame width. the frame is `container + 6rem` and the container tops out - \\
// -  at max-w-5xl, so 1120 is above every real value and only catches a transient over-wide read.      - \\
const __max_frame_w = 1120

// - nudge the stack left inside the full-width frame so the headline's corner fade stays anchored to - \\
// -  the frame's top-right, not to the shifted stack.                                                 - \\
const __shift_x = 70

const __shadow = '0 28px 80px -28px rgba(0,0,0,0.72), 0 0 1px rgba(255,255,255,0.05)'

// - the framed page is this deck's BACKDROP. left plain it renders at the same brightness as the   - \\
// -  cards stacked on it, so the pile flattens into one grey slab. this gradient keeps the middle   - \\
// -  (where the copy lives) untouched and sinks the outer band toward black, which is the depth the - \\
// -  Management section gets for free from the mask baked into its SVG.                             - \\
// - the outer stop is capped at 0.64, not near-1: past that the sales table and the painting inside - \\
// -  the frame go unreadable, and the ring-1 edge disappears so the page loses its silhouette and    - \\
// -  the shadow below it reads as a stray blur.                                                      - \\
const __backdrop_dissolve = 'radial-gradient(ellipse 78% 72% at 44% 40%, transparent 0%, transparent 48%, rgba(0,0,0,0.14) 66%, rgba(0,0,0,0.34) 81%, rgba(0,0,0,0.55) 93%, rgba(0,0,0,0.64) 100%)'

// - FOUR surfaces in one cascade, back to front. x/y/w/h are FIXED canvas units and `z` is the paint - \\
// -  order; every entry after the first overlaps the checkout behind it, so the stack reads as one    - \\
// -  pile instead of three separate panels.                                                            - \\
// - `modal` is anchored to the canvas TOP-RIGHT rather than floated mid-frame. the headline of this   - \\
// -  section lives top-LEFT and its corner fade is anchored at 0% 0%, so the opposite corner is the    - \\
// -  only spot where a 560-wide panel can sit without fighting the copy. keep `payments` where it is: - \\
// -  it covers the checkout frame's bottom-right corner, which is bare art otherwise.                  - \\
// - x: 900 is the RIGHT CEILING for a 560-wide card. between 1024 and 1280 the deck bleeds past a      - \\
// -  width-limited container and the section clips it, so x: 950 shaved ~27px off the modal there.     - \\
// - only the checkout is `framed` — it is a page, so it gets the rounded device edge. the other three - \\
// -  are already self-contained cards and bring their own width, which is why `w` is documentation    - \\
// -  for them rather than an applied style.                                                            - \\
// - every `y` is 180 units above the naive layout so the stack rises INTO the headline block like the - \\
// -  Users section does. `h` has to grow by twice whatever `y` drops: the checkout panel is            - \\
// -  justify-center, so a taller frame re-centres "Purchase" back down and keeps it clear of the       - \\
// -  subhead's last line. raise `y` alone and the two headings collide.                                - \\
const __layout = [
  { key: 'page'     as const, z: 10, x:  130, y: 100, w: 1090, h: 1020, framed: true  },
  { key: 'sales'    as const, z: 20, x:   70, y: 818, w: 1000, h:   0, framed: false },
  { key: 'modal'    as const, z: 30, x:  900, y: 110, w:  560, h:   0, framed: false },
  { key: 'payments' as const, z: 40, x:  900, y: 761, w:  400, h:   0, framed: false },
]

/**
 * @description fixed, motionless stack of the four storefront surfaces, overlapping in one cascade.
 *   purely a visual preview — it carries no timers, no transitions and no scroll-linked motion.
 * @returns {JSX.Element}
 */
export default function StorefrontPreview() {

  const __outer_ref            = useRef<HTMLDivElement>(null)
  const [__scale, __set_scale] = useState(0)

  // - rendered once each (stable refs → no remount when the frame is re-measured). - \\
  const __nodes = useMemo(() => ({
    page    : <StorefrontPreviewPage />,
    modal   : <StorefrontPreviewModal />,
    sales   : <StorefrontPreviewSales />,
    payments: <StorefrontPreviewPayments />,
  }), [])

  // - useLayoutEffect: set the real scale BEFORE first paint so the scale-driven height never flashes. - \\
  useLayoutEffect(() => {

    const __measure = () => {
      // - measure the PARENT (the section's constrained max-w-5xl container) and hard-cap it, so a - \\
      // -  transient over-wide read during the dynamic mount can't push the modal off the frame.    - \\
      const __el = __outer_ref.current
      const __w  = __el?.parentElement?.clientWidth ?? __el?.clientWidth ?? __canvas_w
      __set_scale((Math.min(__w, __max_frame_w) * __bleed) / __canvas_w)
    }
    __measure()
    if (typeof ResizeObserver === 'undefined') return

    const __ro = new ResizeObserver(__measure)
    if (__outer_ref.current) __ro.observe(__outer_ref.current)
    return () => __ro.disconnect()

  }, [])

  // - floor the first paint (before measurement) so it doesn't flash at 0 height / scale(0). - \\
  const __s = __scale || 0.0001

  return (
    <div
      ref       ={__outer_ref}
      className ="pointer-events-none relative w-full select-none aspect-[1480/1227]"
      inert
    >
      <div className="absolute left-0 top-0 origin-top-left" style={{ width: __canvas_w, transform: `scale(${__s})` }}>
        <div className="relative" style={{ width: __canvas_w, height: __canvas_h }}>

          {__layout.map(card => (
            <div
              key      ={card.key}
              className="absolute"
              style    ={{ left: card.x - __shift_x, top: card.y, zIndex: card.z }}
            >
              {card.framed ? (
                <div
                  className="relative overflow-hidden rounded-[34px] ring-1 ring-white/10"
                  style    ={{ width: card.w, height: card.h, boxShadow: __shadow }}
                >
                  {__nodes[card.key]}

                  {/* - edge dissolve, painted INSIDE the frame so the rounded clip carries it. sits - */}
                  {/* -  above the page and below every floating card, which is what pushes those     - */}
                  {/* -  cards visually forward.                                                     - */}
                  <div
                    aria-hidden
                    className="pointer-events-none absolute inset-0"
                    style    ={{ background: __backdrop_dissolve }}
                  />
                </div>
              ) : (
                __nodes[card.key]
              )}
            </div>
          ))}

        </div>
      </div>
    </div>
  )

}
