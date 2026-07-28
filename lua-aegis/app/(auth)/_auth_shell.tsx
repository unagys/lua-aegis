'use client'

// - shared auth-page shell: the ad-reward "painting + panel" split used by /login, /verify-email,       - \\
// - /verified, /reset-password so every auth surface reads identically. pass the panel content as        - \\
// - children; the painting hero (brand + headline + legal) is fixed. light-first + theme-aware (rdark:),  - \\
// - Cursor Gothic. tokens are copied 1:1 from the login split.                                            - \\
import Image                  from 'next/image'
import { motion, AnimatePresence, useReducedMotion,
         type MotionProps }   from 'motion/react'
import { ArrowRight, Eye, EyeClosed, LockPassword } from '@solar-icons/react'
import { Input, Label }       from '@heroui/react'
import { AegisLogo }          from '@/components/icons/aegis_logo'
import { public_asset_path }  from '@/lib/public_asset_url'

const __page      = 'bg-white rdark:bg-[#0e0e0e]'
const __t_head    = 'text-[#1b1b1b] rdark:text-white'
export const __t_sub   = 'text-[#8d8d8d] rdark:text-white/50'
export const __t_faint = 'text-[#9a9a9a] rdark:text-white/40'
const __pill      = 'bg-[#2d2d2d] text-white hover:bg-[#262626] rdark:bg-white rdark:text-[#1a1a1a] rdark:hover:bg-white/90'
const __pill_soft = 'bg-black/[0.05] text-[#1b1b1b] hover:bg-black/[0.08] rdark:bg-white/[0.08] rdark:text-white rdark:hover:bg-white/[0.12]'
const __ease_cls  = 'ease-[cubic-bezier(0.32,0.72,0,1)]'
const __squircle: React.CSSProperties = { cornerShape: 'squircle' } as React.CSSProperties
const __photo_shadow: React.CSSProperties = { textShadow: '0 1px 16px rgba(0,0,0,0.45)' }
// - GPU-only crossfade (scale, not blur) — CSS filter animations can strand at the initial value - \\
// - when motion mounts inside a streamed Suspense boundary, leaving the swap stuck blurred.        - \\
const __btn_swap: MotionProps = {
  initial   : { opacity: 0, scale: 0.9 },
  animate   : { opacity: 1, scale: 1 },
  exit      : { opacity: 0, scale: 0.9 },
  transition: { duration: 0.16, ease: [0.16, 1, 0.3, 1] },
}

// - default painting headline. surfaces that aren't selling Lua Aegis itself (e.g. a seller's public - \\
// - storefront) pass `headline={null}` to drop it and keep just the brand mark + legal links.        - \\
const __default_headline = <>The right way<br />to secure your<br />Lua scripts.</>

// - the painting's legal links. exported so a surface that overrides `legal` (e.g. a seller storefront - \\
// - swapping in its own Terms) still matches the type scale and hover treatment exactly.               - \\
export const __legal_link_cls = 'text-white/90 underline-offset-4 hover:text-white hover:underline transition-colors'

const __default_legal = (
  <>
    <a href="/terms" className={__legal_link_cls}>Terms of Service</a>
    <span className="text-white/30">·</span>
    <a href="/privacy-policy" className={__legal_link_cls}>Privacy Policy</a>
  </>
)

/**
 * @description the painting + panel split. fixed painting hero (right on desktop / top on mobile);
 *   `children` are rendered in the left panel inside the same max-w column the login uses.
 * @param {{ children: React.ReactNode; headline?: React.ReactNode | null; legal?: React.ReactNode; painting?: string | null }} props -
 *   `headline` omitted keeps the default copy, `null` renders no headline at all. `legal` replaces the
 *   Terms / Privacy links on the painting. `painting` swaps the hero art for a seller-supplied url.
 * @returns {JSX.Element}
 */
export function AuthShell({ children, headline, legal, painting }: { children: React.ReactNode; headline?: React.ReactNode | null; legal?: React.ReactNode; painting?: string | null }) {

  const reduce_motion = useReducedMotion()
  const __headline    = headline === undefined ? __default_headline : headline
  const __legal       = legal ?? __default_legal
  // - GPU-only rise (opacity + translateY) — NO CSS filter. animating `filter: blur()` here strands   - \\
  // - at the initial value when motion mounts inside /buy's streamed Suspense boundary, leaving the    - \\
  // - whole panel + painting stuck blurred. transform/opacity always commit.                           - \\
  const rise = (delay = 0): MotionProps => ({
    initial   : reduce_motion ? { opacity: 0 } : { opacity: 0, y: 16 },
    animate   : reduce_motion ? { opacity: 1 } : { opacity: 1, y: 0 },
    transition: { duration: reduce_motion ? 0.2 : 0.7, ease: [0.16, 1, 0.3, 1], delay },
  })

  return (
    <div
      className={`relative isolate h-dvh w-full overflow-hidden ${__page} ${__t_head}`}
      style={{ '--font-sans': "'Cursor Gothic', ui-sans-serif, system-ui, sans-serif", fontSynthesis: 'none', letterSpacing: '-0.5px' } as React.CSSProperties}
      suppressHydrationWarning
    >
      <div className="flex h-full w-full flex-col lg:flex-row-reverse">

        <section style={__squircle} className="relative isolate shrink-0 w-full h-[32dvh] lg:h-auto lg:w-1/2 rounded-b-[40px] lg:rounded-b-none lg:rounded-tl-[52px] lg:rounded-bl-[52px] overflow-hidden select-none">
          {painting
            // - a seller banner is user-supplied and served off the R2 domain — plain <img> for the same - \\
            // - reason as the lockup logo: no remotePatterns entry for a per-seller host path.           - \\
            // eslint-disable-next-line @next/next/no-img-element
            ? <img src={painting} alt="" className="absolute inset-0 h-full w-full object-cover pointer-events-none" />
            : <Image src={public_asset_path('/assets/content/reward.bg.png')} alt="" fill priority quality={85} sizes="(min-width: 1024px) 50vw, 100vw" className="object-cover pointer-events-none" />}
          <div className="absolute inset-0 bg-transparent rdark:bg-black/15 pointer-events-none" />
          <div className="relative z-10 flex h-full flex-col p-7 sm:p-9 lg:p-12">
            <motion.div {...rise(0.1)} className="flex items-center gap-3" style={__photo_shadow}>
              <AegisLogo className="w-5 h-6 sm:w-6 sm:h-7 text-white shrink-0" />
              <span className="text-[16px] sm:text-[19px] font-medium text-white whitespace-nowrap">Lua Aegis</span>
            </motion.div>
            {__headline && (
              <motion.h1 {...rise(0.18)} style={__photo_shadow} className="mt-10 lg:mt-[18%] max-w-full break-words text-[30px] sm:text-[44px] lg:text-[56px] leading-[1.05] font-medium text-white tracking-[-2px]">
                {__headline}
              </motion.h1>
            )}
            <motion.div {...rise(0.26)} className="mt-auto" style={__photo_shadow}>
              <p className="text-[12px] sm:text-[13px] text-white/55">By continuing you agree to our</p>
              <div className="mt-1.5 flex flex-wrap items-center gap-x-3 text-[13px] sm:text-[15px] font-medium">{__legal}</div>
            </motion.div>
          </div>
        </section>

        <section className="flex flex-1 min-h-0 min-w-0 flex-col overflow-hidden">
          <div className="flex flex-1 min-h-0 flex-col overflow-y-auto scrollbar-hide px-6 sm:px-12 lg:px-16 py-8">
            <motion.div {...rise(0.12)} className="m-auto w-full max-w-[392px]">
              {children}
            </motion.div>
          </div>
        </section>

      </div>
    </div>
  )

}

/**
 * @description the panel heading block (title + subtitle) — same scale/spacing as the login views.
 * @param {{ title: string; subtitle?: string }} props
 * @returns {JSX.Element}
 */
export function AuthHeading({ title, subtitle }: { title: string; subtitle?: string }) {
  return (
    <div className="mb-6 space-y-1.5">
      <h2 className="text-[24px] sm:text-[26px] font-medium tracking-[-1px]">{title}</h2>
      {subtitle && <p className={`text-[13.5px] ${__t_sub}`}>{subtitle}</p>}
    </div>
  )
}

/**
 * @description the charcoal/white CTA pill with a loading↔label crossfade. identical to the login Pill.
 * @param {object} props
 * @returns {JSX.Element}
 */
export function AuthPill({ label, loading, type = 'button', disabled, withArrow, onClick, variant }: { label: string; loading: boolean; type?: 'submit' | 'button'; disabled?: boolean; withArrow?: boolean; onClick?: () => void; variant?: 'soft' }) {
  return (
    <button
      type={type} onClick={onClick} disabled={disabled || loading}
      className={`group relative flex h-12 w-full items-center justify-center rounded-full text-[14px] font-medium transition-[transform,background-color,color,opacity] duration-150 ${__ease_cls} active:scale-[0.97] disabled:pointer-events-none disabled:opacity-50 ${variant === 'soft' ? __pill_soft : __pill}`}
    >
      <AnimatePresence mode="wait" initial={false}>
        {loading ? (
          <motion.span key="spin" {...__btn_swap} className="h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent opacity-70" />
        ) : (
          <motion.span key="label" {...__btn_swap} className="flex items-center gap-1.5">
            {label}
            {withArrow && <ArrowRight size={15} color="currentColor" weight="Linear" className={`transition-transform duration-200 ${__ease_cls} group-hover:translate-x-0.5`} />}
          </motion.span>
        )}
      </AnimatePresence>
    </button>
  )
}

/**
 * @description a low-emphasis centered link/button — same as the login SoftLink. renders an <a> when
 *   `href` is given, otherwise a button.
 * @param {object} props
 * @returns {JSX.Element}
 */
export function AuthSoftLink({ children, href, onClick, subtle }: { children: React.ReactNode; href?: string; onClick?: () => void; subtle?: boolean }) {
  const cls = `block w-full text-center text-[11.5px] transition-[transform,color] duration-150 ${__ease_cls} active:scale-[0.98] ${subtle ? `${__t_faint} hover:text-[#6c6c6c] rdark:hover:text-white/55` : `${__t_sub} hover:text-[#1b1b1b] rdark:hover:text-white/80`}`
  if (href) return <a href={href} className={cls}>{children}</a>
  return <button type="button" onClick={onClick} className={cls}>{children}</button>
}

/**
 * @description a password input matching the login PasswordField (icon overlay + show/hide toggle).
 * @param {object} props
 * @returns {JSX.Element}
 */
export function AuthPasswordField({ id, label, value, onValue, placeholder, autoComplete, show, onToggle, hint, hintBad }: { id: string; label: string; value: string; onValue: (v: string) => void; placeholder?: string; autoComplete?: string; show: boolean; onToggle: () => void; hint?: string; hintBad?: boolean }) {
  return (
    <div>
      <Label htmlFor={id} className={`mb-1.5 block text-[11px] font-medium ${__t_sub}`}>{label}</Label>
      <div className="relative">
        <span className={`pointer-events-none absolute left-3.5 top-1/2 z-10 -translate-y-1/2 ${__t_faint}`}><LockPassword size={15} color="currentColor" /></span>
        <Input id={id} name={id} variant="secondary" fullWidth type={show ? 'text' : 'password'} value={value} onChange={e => onValue(e.target.value)} placeholder={placeholder} autoComplete={autoComplete} spellCheck={false} className="!h-[48px] !rounded-2xl !pl-10 !pr-11 !text-[14px]" />
        <button type="button" tabIndex={-1} aria-label={show ? 'Hide' : 'Show'} onClick={onToggle} className={`absolute right-2 top-1/2 z-10 grid h-7 w-7 -translate-y-1/2 place-items-center rounded-lg ${__t_faint} transition-colors hover:bg-black/5 rdark:hover:bg-white/10`}>
          {show ? <Eye size={15} color="currentColor" /> : <EyeClosed size={15} color="currentColor" />}
        </button>
      </div>
      {hint && <p className={`mt-1.5 text-[11px] ${hintBad ? 'text-red-500/80' : __t_faint}`}>{hint}</p>}
    </div>
  )
}
