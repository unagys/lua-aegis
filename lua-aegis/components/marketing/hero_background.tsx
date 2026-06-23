// - hero background: pure-black top → green halftone dot-glow that rises and ENDS at the wave-      - \\
// - divider line (~80% down), not bleeding to the very bottom. dots fade out toward the top so the   - \\
// - headline area stays black. fully decorative + static.                                             - \\
// - PERF: no backdrop-filter — that re-blurs every frame under Lenis smooth-scroll (heavy jank). the   - \\
// - bottom "blur" is faked with a plain gradient bloom (zero compositor cost), and the whole stack is   - \\
// - promoted to one GPU layer (translateZ(0)) so scrolling just composites it instead of re-painting.   - \\

// - ambient bloom: soft green light peaking ~73% down, whitish cores at the two corners. fills gaps. - \\
const __glow = [
  'radial-gradient(40% 30% at 14% 73%, rgba(220,255,228,0.92), rgba(52,211,153,0.58) 26%, rgba(34,197,94,0) 62%)',
  'radial-gradient(40% 30% at 86% 73%, rgba(220,255,228,0.92), rgba(52,211,153,0.58) 26%, rgba(34,197,94,0) 62%)',
  'radial-gradient(120% 44% at 50% 80%, rgba(34,197,94,0.70), rgba(34,197,94,0) 74%)',
].join(',')

// - dot field: brighter + taller than the bloom — the layer the grid carves into dots. the trailing - \\
// - linear band keeps mid dots visible and fades them above + below so the band stays contained.      - \\
const __dot_field = [
  'radial-gradient(42% 34% at 14% 71%, rgba(225,255,232,0.98), rgba(120,240,170,0.7) 28%, rgba(74,222,128,0) 62%)',
  'radial-gradient(42% 34% at 86% 71%, rgba(225,255,232,0.98), rgba(120,240,170,0.7) 28%, rgba(74,222,128,0) 62%)',
  'radial-gradient(135% 52% at 50% 78%, rgba(74,222,128,0.85), rgba(74,222,128,0) 70%)',
  'linear-gradient(to bottom, rgba(74,222,128,0) 44%, rgba(74,222,128,0.42) 68%, rgba(74,222,128,0) 86%)',
].join(',')

// - fine halftone grid as an alpha mask: opaque dot center → transparent gap, tiled every 5px. - \\
const __dot_mask = 'radial-gradient(circle at center, #000 1.2px, transparent 1.7px)'

// - bottom bloom: a cheap gradient painted OVER the dots — washes the lowest dots into smooth light - \\
// - (the faked dissolve) and lights the two corner cores right at the cut line. no filter cost.      - \\
const __bottom_bloom = [
  'radial-gradient(46% 22% at 14% 77%, rgba(228,255,235,0.85), rgba(74,222,128,0) 60%)',
  'radial-gradient(46% 22% at 86% 77%, rgba(228,255,235,0.85), rgba(74,222,128,0) 60%)',
].join(',')

// - vertical envelope: keeps the whole green stack visible to ~72% then fades it out by ~86%, so it - \\
// - dissolves right across the wave line and never reaches the very bottom. masks the wrapper (incl.  - \\
// - the black base) — fine, the marketing layout is black behind it, so the bottom stays black.        - \\
const __envelope = 'linear-gradient(to bottom, #000 0%, #000 72%, transparent 86%)'

/**
 * @description decorative hero background — green halftone dot-glow that rises and ends at the wave line
 * @returns {JSX.Element}
 */
export function MarketingHeroBackground() {

  return (
    <div
      aria-hidden ="true"
      className   ="pointer-events-none absolute inset-0 -z-10 overflow-hidden"
      // - envelope mask caps the bottom at the wave line; translateZ(0) promotes the stack to one - \\
      // - GPU layer (no-op displacement under the section's perspective) so scroll just composites it. - \\
      style       ={{
        transform      : 'translateZ(0)',
        WebkitMaskImage: __envelope,
        maskImage      : __envelope,
      }}
    >

      {/* - base - */}
      <div className="absolute inset-0 bg-black" />

      {/* - ambient green bloom - */}
      <div className="absolute inset-0" style={{ background: __glow, opacity: 0.55 }} />

      {/* - halftone dots: the dot field shown only through the fine grid mask - */}
      <div
        className ="absolute inset-0"
        style     ={{
          background        : __dot_field,
          WebkitMaskImage   : __dot_mask,
          maskImage         : __dot_mask,
          WebkitMaskSize    : '5px 5px',
          maskSize          : '5px 5px',
          WebkitMaskPosition: 'center',
          maskPosition      : 'center',
        }}
      />

      {/* - faked bloom right at the cut line - */}
      <div className="absolute inset-0" style={{ background: __bottom_bloom }} />

    </div>
  )

}
