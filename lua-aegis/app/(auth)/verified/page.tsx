'use client'

// - email-verification success screen. reached after the /verify-email confirm POST succeeds. reuses    - \\
// - the login "painting + panel" split exactly; the panel shows an "All done!" state, then auto-redirects - \\
// - to /login after 3s so the user can sign in. light-first + theme-aware (rdark:), Cursor Gothic.        - \\
import { useEffect }          from 'react'
import Image                  from 'next/image'
import { motion, useReducedMotion,
         type MotionProps }   from 'motion/react'
import { CheckCircle }        from '@solar-icons/react'
import { AegisLogo }          from '@/components/icons/aegis_logo'

// - tokens copied from the login split so the two surfaces read identically. - \\
const __page    = 'bg-white rdark:bg-[#0e0e0e]'
const __t_head  = 'text-[#1b1b1b] rdark:text-white'
const __t_sub   = 'text-[#8d8d8d] rdark:text-white/50'
const __squircle: React.CSSProperties = { cornerShape: 'squircle' } as React.CSSProperties
const __photo_shadow: React.CSSProperties = { textShadow: '0 1px 16px rgba(0,0,0,0.45)' }

const __redirect_ms = 3000

/**
 * @description /verified — "All done!" confirmation shown right after email verification, then bounces
 *   the user to /login (they're not signed in yet — verification doesn't mint a session).
 * @returns {JSX.Element}
 */
export default function VerifiedPage() {

  const reduce_motion = useReducedMotion()

  const rise = (delay = 0): MotionProps => ({
    initial   : reduce_motion ? { opacity: 0 } : { opacity: 0, y: 16, filter: 'blur(6px)' },
    animate   : reduce_motion ? { opacity: 1 } : { opacity: 1, y: 0, filter: 'blur(0px)' },
    transition: { duration: reduce_motion ? 0.2 : 0.7, ease: [0.16, 1, 0.3, 1], delay },
  })

  // - auto-redirect to sign-in after a short beat. - \\
  useEffect(() => {
    const t = setTimeout(() => { window.location.href = '/login' }, __redirect_ms)
    return () => clearTimeout(t)
  }, [])

  return (
    <div
      className={`relative isolate h-dvh w-full overflow-hidden ${__page} ${__t_head}`}
      style={{ '--font-sans': "'Cursor Gothic', ui-sans-serif, system-ui, sans-serif", fontSynthesis: 'none', letterSpacing: '-0.5px' } as React.CSSProperties}
      suppressHydrationWarning
    >
      {/* SPLIT — painting (right on desktop, top on mobile) + panel (left/bottom). identical to /login. */}
      <div className="flex h-full w-full flex-col lg:flex-row-reverse">

        {/* !!! PAINTING HERO !!! */}
        <section
          style={__squircle}
          className="relative isolate shrink-0 w-full h-[32dvh] lg:h-auto lg:w-1/2 rounded-b-[40px] lg:rounded-b-none lg:rounded-tl-[52px] lg:rounded-bl-[52px] overflow-hidden select-none"
        >
          <Image src="/assets/content/reward.bg.png" alt="" fill priority quality={85} sizes="(min-width: 1024px) 50vw, 100vw" className="object-cover pointer-events-none" />
          <div className="absolute inset-0 bg-transparent rdark:bg-black/15 pointer-events-none" />

          <div className="relative z-10 flex h-full flex-col p-7 sm:p-9 lg:p-12">
            <motion.div {...rise(0.1)} className="flex items-center gap-3" style={__photo_shadow}>
              <AegisLogo className="w-5 h-6 sm:w-6 sm:h-7 text-white shrink-0" />
              <span className="text-[16px] sm:text-[19px] font-medium text-white whitespace-nowrap">Lua Aegis</span>
            </motion.div>

            <motion.h1 {...rise(0.18)} style={__photo_shadow} className="mt-10 lg:mt-[18%] max-w-full break-words text-[30px] sm:text-[44px] lg:text-[56px] leading-[1.05] font-medium text-white tracking-[-2px]">
              The right way<br />to secure your<br />Lua scripts.
            </motion.h1>

            <motion.div {...rise(0.26)} className="mt-auto" style={__photo_shadow}>
              <p className="text-[12px] sm:text-[13px] text-white/55">By continuing you agree to our</p>
              <div className="mt-1.5 flex items-center gap-3 text-[13px] sm:text-[15px] font-medium">
                <a href="/terms" className="text-white/90 underline-offset-4 hover:text-white hover:underline transition-colors">Terms of Service</a>
                <span className="text-white/30">·</span>
                <a href="/privacy-policy" className="text-white/90 underline-offset-4 hover:text-white hover:underline transition-colors">Privacy Policy</a>
              </div>
            </motion.div>
          </div>
        </section>

        {/* !!! PANEL — "All done!" !!! */}
        <section className="flex flex-1 min-h-0 min-w-0 flex-col overflow-hidden">
          <div className="flex flex-1 min-h-0 flex-col overflow-y-auto scrollbar-hide px-6 sm:px-12 lg:px-16 py-8">
            <motion.div {...rise(0.12)} className="m-auto w-full max-w-[392px] text-center">

              <motion.div {...rise(0.18)} className="mx-auto mb-6 grid h-14 w-14 place-items-center rounded-full bg-emerald-500/12 text-emerald-600 rdark:text-emerald-300">
                <CheckCircle size={30} color="currentColor" weight="Bold" />
              </motion.div>

              <motion.h2 {...rise(0.24)} className="text-[26px] sm:text-[30px] font-medium tracking-[-1px]">All done!</motion.h2>
              <motion.p {...rise(0.3)} className={`mt-2 text-[13.5px] ${__t_sub}`}>Your email is verified. Taking you to sign in…</motion.p>

            </motion.div>
          </div>
        </section>

      </div>
    </div>
  )

}
