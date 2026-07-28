'use client'

// - marketing Invite Rewards composite — LIVE (not an image), and deliberately STILL. four real       - \\
// -  surfaces sit in ONE fixed overlapping stack, copying the composition of the Users section's       - \\
// -  canvas: a big surface behind, with the smaller ones laid across it so they cascade rather than    - \\
// -  line up. the public invite page sits at the back, the owner's config modal covers its right, and  - \\
// -  the rewards ledger plus the economy panel overlap its bottom edge.                                 - \\
// - nothing here moves: no cycling, no page turn, no entrance. the reader is meant to read a still     - \\
// -  frame of the product. dark-locked + non-interactive (`inert`), scaled to fit the section width.   - \\
// -  geometry is identical to storefront_preview.tsx so the two sections stack the same down the page. - \\
import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { InvitePreviewPage }   from '@/components/marketing/invite_preview_page'
import { InvitePreviewModal }  from '@/components/marketing/invite_preview_modal'
import { InvitePreviewLedger } from '@/components/marketing/invite_preview_ledger'
import { InvitePreviewGrowth } from '@/components/marketing/invite_preview_growth'

// - fixed design canvas; the whole stack scales by (frame / w). - \\
const __canvas_w = 1480
// - held identical to storefront_preview.tsx: 1227 is the value that makes this section render at   - \\
// -  exactly the Users section's height ("Know your audience"), 1177px at lg. the two monetisation   - \\
// -  sections must measure the same as their reference, otherwise the cluster reads as ragged.       - \\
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
// - the outer stop is capped at 0.64, not near-1: past that the rewards ledger and the painting go - \\
// -  unreadable and the ring-1 edge disappears with them.                                           - \\
// - kept byte-identical to the storefront deck's: the two sections sit in the same scroll cluster  - \\
// -  and a different falloff on each reads as one of them being mis-lit.                            - \\
const __backdrop_dissolve = 'radial-gradient(ellipse 78% 72% at 44% 40%, transparent 0%, transparent 48%, rgba(0,0,0,0.14) 66%, rgba(0,0,0,0.34) 81%, rgba(0,0,0,0.55) 93%, rgba(0,0,0,0.64) 100%)'

// - FOUR surfaces in one cascade, back to front. x/y/w/h are FIXED canvas units and `z` is the paint - \\
// -  order; every entry after the first overlaps the invite page behind it, so the stack reads as one - \\
// -  pile instead of three separate panels.                                                            - \\
// - `modal` deliberately does NOT mirror the storefront deck's top-right anchor. this page is a split - \\
// -  with the invite copy on the LEFT and the painting on the right, so a left-corner modal buries     - \\
// -  "Invite friends to …" and the invite link — the one line that says what the public page is. it    - \\
// -  stays mid-right, over the painting, where it covers nothing that has to be read.                  - \\
// - only the invite page is `framed` — it is a page, so it gets the rounded device edge. the other    - \\
// -  three are already self-contained cards and bring their own width, which is why `w` is            - \\
// -  documentation for them rather than an applied style.                                              - \\
// - every `y` is 180 units above the naive layout so the stack rises INTO the headline block like the - \\
// -  Users section does. held at the same 180 as the storefront deck: the two sit in the same scroll   - \\
// -  cluster, and a different rise on each reads as one of them being misaligned. `h` grows with the   - \\
// -  rise for the same justify-center reason as the storefront checkout.                               - \\
// - `growth` is the LOWEST surface, so its bottom alone sets the empty run between the stack and the  - \\
// -  section edge: 830 leaves 249px. that is deliberately looser than the storefront deck's 190px —    - \\
// -  the section height is pinned by __canvas_h, so moving this card only trades stack density for     - \\
// -  tail space and never changes how tall the section renders.                                        - \\
const __layout = [
  { key: 'page'   as const, z: 10, x:  130, y: 100, w: 1090, h: 820, framed: true  },
  { key: 'ledger' as const, z: 20, x:   70, y: 684, w: 1000, h:   0, framed: false },
  { key: 'modal'  as const, z: 30, x:  900, y: 310, w:  560, h:   0, framed: false },
  { key: 'growth' as const, z: 40, x:  900, y: 830, w:  400, h:   0, framed: false },
]

/**
 * @description fixed, motionless stack of the four invite surfaces, overlapping in one cascade. purely
 *   a visual preview — it carries no timers, no transitions and no scroll-linked motion.
 * @returns {JSX.Element}
 */
export default function InvitePreview() {

  const __outer_ref            = useRef<HTMLDivElement>(null)
  const [__scale, __set_scale] = useState(0)

  // - rendered once each (stable refs → no remount when the frame is re-measured). - \\
  const __nodes = useMemo(() => ({
    page  : <InvitePreviewPage />,
    modal : <InvitePreviewModal />,
    ledger: <InvitePreviewLedger />,
    growth: <InvitePreviewGrowth />,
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
