'use client'

import type { CSSProperties } from 'react'

// - self-contained circular dot-matrix loader. the /ad-reward dotmatrix infra (DotMatrixBase +  - \\
// - hooks + dmx CSS) isn't in this repo, so this mirrors the DotmCircular2 spec directly: a 5x5  - \\
// - grid under a circular mask (corners dropped), with a 12-dot ring that runs a chasing opacity - \\
// - pulse. swap for the real DotmCircular2 if its core/hooks/CSS land in the repo.                - \\

// - ring dots as row-major indices in the 5x5 grid (clockwise) — matches DotmCircular2's RING_PATH. - \\
const __ring: readonly number[] = [1, 2, 3, 9, 14, 19, 23, 22, 21, 15, 10, 5]

/**
 * @description circular dot-matrix loading indicator for the reward panel.
 * @param {{ className?: string }} props
 * @returns {JSX.Element}
 */
export function DotLoader({ className = '' }: { className?: string }) {

  return (
    <div role="status" aria-label="Loading" className={`grid grid-cols-5 gap-1.5 text-[#1b1b1b] dark:text-white ${className}`}>
      {Array.from({ length: 25 }).map((_, i) => {
        const row    = Math.floor(i / 5)
        const col    = i % 5
        const corner = (row === 0 || row === 4) && (col === 0 || col === 4)
        if (corner) return <span key={i} className="w-1.5 h-1.5" aria-hidden />
        const order = __ring.indexOf(i)
        if (order === -1) {
          // - inner masked dot — faint, centre slightly brighter (matches BASE_OPACITY / centre). - \\
          return <span key={i} className="w-1.5 h-1.5 rounded-full bg-current" style={{ opacity: i === 12 ? 0.18 : 0.08 }} aria-hidden />
        }
        // - ring dot — chasing pulse, staggered by ring position so the highlight rotates. - \\
        return (
          <span
            key       ={i}
            aria-hidden
            className ="w-1.5 h-1.5 rounded-full bg-current animate-dmx-ring"
            style     ={{ animationDelay: `${-(order / __ring.length) * 1.2}s` } as CSSProperties}
          />
        )
      })}
    </div>
  )

}
