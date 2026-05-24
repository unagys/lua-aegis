'use client'

// - directional slide between project sections. moving UP in the sidebar order (e.g. Project Config → - \\
// - Project) slides the new content in from the LEFT; moving DOWN (e.g. Project → Webhooks) slides it    - \\
// - in from the RIGHT. first mount (deep link / refresh) fades in with no horizontal slide.              - \\
import { motion }       from 'motion/react'
import { useParams }    from 'next/navigation'

// - source of truth for sidebar order. matches lib/use_project_sub_nav.ts. - \\
const __order = ['project_config', 'script_config', 'webhooks', 'halo_functions']

// - module-level cursor tracks the last section the user was on so the NEXT mount knows which way to    - \\
// - slide. survives template re-mounts (template re-mounts on every navigation); resets on full page load. - \\
let __prev_idx: number | null = null

function __compute_direction(current_idx: number): -1 | 0 | 1 {
  if (__prev_idx === null) {
    __prev_idx = current_idx
    return 0
  }
  const delta = current_idx - __prev_idx
  __prev_idx  = current_idx
  if (delta > 0) return 1    // - went DOWN the list → new section enters from the right - \\
  if (delta < 0) return -1   // - went UP   the list → new section enters from the left  - \\
  return 0
}

export default function SectionTemplate({ children }: { children: React.ReactNode }) {

  const params  = useParams()
  const section = typeof params.section === 'string' ? params.section : ''
  const idx     = __order.indexOf(section)
  const dir     = idx === -1 ? 0 : __compute_direction(idx)

  // - direction translates to the x-offset the new content starts at; 0 = no slide on first mount. - \\
  const initial_x = dir === 1 ? 28 : dir === -1 ? -28 : 0

  return (
    <motion.div
      initial   ={{ opacity: 0, x: initial_x, filter: 'blur(4px)' }}
      animate   ={{ opacity: 1, x: 0,         filter: 'blur(0px)' }}
      transition={{
        x      : { duration: 0.38, ease: [0.32, 0.72, 0, 1] },
        opacity: { duration: 0.26, ease: 'easeOut'           },
        filter : { duration: 0.22, ease: 'easeOut'           },
      }}
      style={{ willChange: 'transform, opacity, filter' }}
    >
      {children}
    </motion.div>
  )
}
