'use client'

import { useEffect, useState }                 from 'react'
import { motion, AnimatePresence,
         useReducedMotion }                    from 'motion/react'
import { Sun, Moon }                           from '@solar-icons/react'
import { useTheme }                            from '@/components/layout/theme'

// - light/dark toggle that sits on the painting card (top-right), so it stays white-on-photo in    - \\
// - both themes. flips the explicit pref via useTheme — persists to the __atmc__theme cookie +      - \\
// - rewrites the <html> .light/.dark class the page styles off via the class-only `rdark:` variant. - \\
// - icon gated on mount so the 'system' SSR fallback can't hydration-mismatch the resolved theme.   - \\

/**
 * @description sun/moon button toggling the app light/dark theme. white glyph for the painting.
 * @param {{ className?: string }} props - positioning classes from the caller
 * @returns {JSX.Element}
 */
export function ThemeToggle({ className = '' }: { className?: string }) {

  const { resolved, set_theme } = useTheme()
  const reduce_motion           = useReducedMotion()
  const [mounted, set_mounted]  = useState(false)

  useEffect(() => { set_mounted(true) }, [])

  const is_dark = resolved === 'dark'

  // - flip the theme with a View-Transitions slide (the new theme wipes in from the toggle side). - \\
  // - the class is flipped synchronously inside the VT callback so the "after" snapshot already     - \\
  // - carries it; set_theme still persists the cookie + React state. reduced-motion / unsupported    - \\
  // - browsers fall back to an instant flip.                                                          - \\
  const on_toggle = () => {

    const next = is_dark ? 'light' : 'dark'
    const root = document.documentElement
    const flip = () => {
      root.classList.remove('light', 'dark')
      root.classList.add(next)
      set_theme(next)
    }
    const svt = (document as Document & { startViewTransition?: (cb: () => void) => { finished: Promise<void> } }).startViewTransition
    if (reduce_motion || typeof svt !== 'function') { flip(); return }
    root.classList.add('theme-sliding')
    svt.call(document, flip).finished.finally(() => root.classList.remove('theme-sliding'))

  }

  return (
    <button
      type      ="button"
      aria-label={`Switch to ${is_dark ? 'light' : 'dark'} theme`}
      onClick   ={on_toggle}
      style     ={{ filter: 'drop-shadow(0 1px 10px rgba(0,0,0,0.45))' }}
      className ={`inline-flex items-center justify-center cursor-pointer text-white/80 hover:text-white active:scale-90 transition-[color,transform] ${className}`}
    >
      <AnimatePresence mode="wait" initial={false}>
        {mounted && (
          <motion.span
            key       ={is_dark ? 'sun' : 'moon'}
            initial   ={reduce_motion ? { opacity: 0 } : { opacity: 0, rotate: -45, scale: 0.5 }}
            animate   ={reduce_motion ? { opacity: 1 } : { opacity: 1, rotate: 0, scale: 1 }}
            exit      ={reduce_motion ? { opacity: 0 } : { opacity: 0, rotate: 45, scale: 0.5 }}
            transition={{ duration: 0.22, ease: [0.32, 0.72, 0, 1] }}
            className ="inline-flex"
          >
            {is_dark
              ? <Sun  size={20} color="currentColor" weight="Bold" aria-hidden />
              : <Moon size={20} color="currentColor" weight="Bold" aria-hidden />}
          </motion.span>
        )}
      </AnimatePresence>
    </button>
  )

}
