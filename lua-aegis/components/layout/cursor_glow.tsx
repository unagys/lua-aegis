'use client'

// - cursor-following glow — shared helper. soft spotlight + glowing border ring yang ngikutin   - \\
// - mouse lewat CSS custom props (--gx/--gy), tanpa state React. diangkat dari tombol account    - \\
// - di mobile drawer biar desktop sidebar nav bisa pake efek yang sama persis.                   - \\
import type { MouseEvent } from 'react'
import { cn }              from '@/lib/utils'

/**
 * @description writes the cursor's local x/y into the `--gx` / `--gy` CSS custom properties on the
 *   hovered element. attach to the positioned host; the glow layers (descendants) read those vars.
 *   pure DOM mutation — never triggers a re-render.
 * @param {MouseEvent<HTMLElement>} e - mousemove event from the host element
 * @returns {void}
 */
export function on_glow_move(e: MouseEvent<HTMLElement>): void {

  const r = e.currentTarget.getBoundingClientRect()
  e.currentTarget.style.setProperty('--gx', `${e.clientX - r.left}px`)
  e.currentTarget.style.setProperty('--gy', `${e.clientY - r.top}px`)

}

interface cursor_glow_props {
  radius?: string
}

/**
 * @description the two glow overlay layers — a masked border ring + a soft spotlight fill, both
 *   centred on the cursor (`--gx`/`--gy`) and faded in on hover. must sit inside a `group relative`
 *   host that owns the `on_glow_move` handler. each layer clips its own gradient via `radius`, so the
 *   host doesn't need `overflow-hidden` (keeps the host's keyboard focus ring intact).
 * @param {cursor_glow_props} props
 * @param {string} [props.radius] - tailwind rounded-* class matching the host's corner radius
 * @returns {JSX.Element}
 */
export function CursorGlowLayers({ radius = 'rounded-2xl' }: cursor_glow_props) {

  const layer = cn('pointer-events-none absolute inset-0 opacity-0 group-hover:opacity-100 transition-opacity duration-300', radius)

  return (
    <>
      <span
        aria-hidden
        className={layer}
        style    ={{
          padding             : '1px',
          // - hue via --glow-rgb (set per theme in globals.css) so the ring reads on light + dark. - \\
          background          : 'radial-gradient(140px circle at var(--gx,50%) var(--gy,50%), rgb(var(--glow-rgb, 140 150 255) / 0.55), transparent 65%)',
          WebkitMask          : 'linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0)',
          WebkitMaskComposite : 'xor',
          maskComposite       : 'exclude',
        }}
      />
      <span
        aria-hidden
        className={layer}
        style    ={{ background: 'radial-gradient(120px circle at var(--gx,50%) var(--gy,50%), rgb(var(--glow-rgb, 140 150 255) / 0.12), transparent 70%)' }}
      />
    </>
  )

}
