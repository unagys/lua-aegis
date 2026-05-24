'use client'

// - shared layout for /integrations/discord and its sub-routes. wraps children in motion.div keyed by - \\
// - pathname so route changes animate a slide+fade transition (list ↔ Manage). honors prefers-reduced- - \\
// - motion via the motion library defaults.                                                            - \\
import { usePathname }              from 'next/navigation'
import { motion, AnimatePresence }  from 'motion/react'

const __ease = [0.22, 1, 0.36, 1] as const

/**
 * @description discord integrations layout — slide animation between list and Manage views.
 * @param {{ children: React.ReactNode }} props
 * @returns {JSX.Element}
 */
export default function IntegrationsDiscordLayout({ children }: { children: React.ReactNode }) {

  const pathname = usePathname()

  // - is_detail tells us whether we're on a [guild_id] sub-route — controls slide direction so detail - \\
  // - enters from the right and the list re-enters from the left.                                      - \\
  const is_detail = /\/integrations\/discord\/[^/]+/.test(pathname)

  return (
    <AnimatePresence mode="wait" initial={false}>
      <motion.div
        key       ={pathname}
        initial   ={{ opacity: 0, x: is_detail ?  20 : -20, filter: 'blur(3px)' }}
        animate   ={{ opacity: 1, x: 0,                     filter: 'blur(0px)' }}
        exit      ={{ opacity: 0, x: is_detail ? -20 :  20, filter: 'blur(3px)' }}
        transition={{ duration: 0.2, ease: __ease }}
      >
        {children}
      </motion.div>
    </AnimatePresence>
  )

}
