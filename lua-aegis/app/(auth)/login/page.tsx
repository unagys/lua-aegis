'use client'

// - lua-aegis login / sign-up — ad-reward "painting + panel" split, image on the RIGHT, form LEFT.  - \\
// - light-first + theme-aware (rdark:), SF Pro, monochrome pills. all auth logic preserved.    - \\
import { useState, useEffect, Suspense } from 'react'
import { useRouter, useSearchParams }    from 'next/navigation'
import { motion, AnimatePresence, useReducedMotion,
         type MotionProps }              from 'motion/react'
import Image                             from 'next/image'
import { Key, Eye, EyeClosed, LockPassword,
         Letter, User, ArrowRight, Gift,
         ConfoundedSquare }              from '@solar-icons/react'
import { Input, Label, ScrollShadow }    from '@heroui/react'
import { useSession }                    from '@/components/layout/topbar'
import { api_url }                       from '@/lib/utils'
import { AegisLogo }                     from '@/components/icons/aegis_logo'
import { TurnstileWidget,
         __turnstile_configured }        from '@/components/security/turnstile_widget'
import { __terms_doc,
         type legal_block,
         type legal_section }            from '@/lib/legal_content'
import { public_asset_path }             from '@/lib/public_asset_url'

type auth_view = 'auth' | 'check_email' | 'forgot' | 'tos' | 'email_taken'

// !!! SPLIT TOKENS — copied from the ad-reward landing so the two surfaces read identically. !!!
const __page    = 'bg-white rdark:bg-[#0e0e0e]'
const __t_head  = 'text-[#1b1b1b] rdark:text-white'
const __t_sub   = 'text-[#8d8d8d] rdark:text-white/50'
const __t_faint = 'text-[#9a9a9a] rdark:text-white/40'
// - primary pill: charcoal on light, white on dark (app CTA convention). soft = secondary. - \\
const __pill      = 'bg-[#2d2d2d] text-white hover:bg-[#262626] rdark:bg-white rdark:text-[#1a1a1a] rdark:hover:bg-white/90'
const __pill_soft = 'bg-black/[0.05] text-[#1b1b1b] hover:bg-black/[0.08] rdark:bg-white/[0.08] rdark:text-white rdark:hover:bg-white/[0.12]'
const __inset     = 'bg-black/[0.04] rdark:bg-white/[0.06]'
const __ease_cls  = 'ease-[cubic-bezier(0.32,0.72,0,1)]'
const __squircle: React.CSSProperties = { cornerShape: 'squircle' } as React.CSSProperties
// - CTA label↔spinner crossfade — blur masks the swap so it reads as one morph, not two objects. - \\
const __btn_swap: MotionProps = {
  initial   : { opacity: 0, filter: 'blur(4px)' },
  animate   : { opacity: 1, filter: 'blur(0px)' },
  exit      : { opacity: 0, filter: 'blur(4px)' },
  transition: { duration: 0.16, ease: [0.16, 1, 0.3, 1] },
}
const __photo_shadow: React.CSSProperties = { textShadow: '0 1px 16px rgba(0,0,0,0.45)' }

// - only ever follow a same-origin RELATIVE path after auth — never an attacker-supplied javascript: / - \\
// - external URL. backslashes are rejected too: browsers normalise '/\evil.com' to '//evil.com',        - \\
// - which would turn a ?next= link into an open redirect.                                                - \\
function __safe_redirect(r: unknown): string {
  return typeof r === 'string' && r.startsWith('/') && !r.startsWith('//') && !r.includes('\\') ? r : '/dashboard'
}

/**
 * @description login + sign-up page. sign-in is email+password (login-key fallback + Discord); sign-up
 *   is email+password+username+license key with optional Discord. handles the post-signup "check email"
 *   state, forgot-password, and verification banners.
 * @returns {JSX.Element}
 */
function LoginPageInner() {
  const router        = useRouter()
  const search_params = useSearchParams()
  const { user }      = useSession()
  const reduce_motion = useReducedMotion()

  // - staggered cinematic reveal, matched to the ad-reward landing. - \\
  const rise = (delay = 0): MotionProps => ({
    initial   : reduce_motion ? { opacity: 0 } : { opacity: 0, y: 16, filter: 'blur(6px)' },
    animate   : reduce_motion ? { opacity: 1 } : { opacity: 1, y: 0, filter: 'blur(0px)' },
    transition: { duration: reduce_motion ? 0.2 : 0.7, ease: [0.16, 1, 0.3, 1], delay },
  })

  // - initialize from url params — avoids a flash back to the login tab after an oauth redirect. - \\
  const __url_tab      = search_params.get('tab')
  const __url_error    = search_params.get('error')
  const __maintenance_login = search_params.get('maintenance') === '1'
  // - ?discord_tos=1 = the OAuth callback bounced a NEW Discord user here to accept the Terms. - \\
  const __url_discord_tos = search_params.get('discord_tos') === '1'
  const __url_verify   = search_params.get('verify')
  const __url_verified = search_params.get('verified') === '1'
  // - ?invite=CODE handoff from the management bot's /invite generate DM. - \\
  const __url_invite   = (search_params.get('invite') ?? '').replace(/[^A-Za-z0-9]/g, '').slice(0, 16)
  // - ?ref=CODE handoff from a referral link (/join redirects here with it). pre-fills the referral box. - \\
  const __url_ref      = (search_params.get('ref') ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 16)

  const [tab,  set_tab]  = useState<'login' | 'signup'>(__url_invite || __url_discord_tos || __url_tab === 'signup' ? 'signup' : 'login')
  const [view, set_view] = useState<auth_view>(__url_discord_tos ? 'tos' : 'auth')
  // - which sign-up flow the ToS gate is gating: the email/password form, or the Discord one-click.    - \\
  // - both accept the Terms first; email also solves a captcha, Discord then proceeds to OAuth. - \\
  const [tos_flow, set_tos_flow] = useState<'email' | 'discord'>(__url_discord_tos ? 'discord' : 'email')

  // - shared credential fields - \\
  const [email,    set_email]    = useState('')
  const [password, set_password] = useState('')
  const [show_pw,  set_show_pw]  = useState(false)

  // - login: optional 32-char login-key fallback - \\
  const [use_key, set_use_key] = useState(false)
  const [api_key, set_api_key] = useState('')

  // - sign-up fields - \\
  const [username,    set_username]    = useState('')
  // - optional referral code (pre-filled from ?ref=, editable). ties the new account to a referrer. - \\
  const [referral_code, set_referral_code] = useState(__url_ref)

  // - ToS gate (sign-up): the solved Cloudflare Turnstile token. - \\
  const [turnstile_token, set_turnstile_token] = useState<string | null>(null)

  // - forgot / check-email - \\
  const [forgot_email,  set_forgot_email]  = useState('')
  const [pending_email, set_pending_email] = useState('')
  // - client cooldown mirroring the server's 1-resend-per-minute limit on /resend-verification. - \\
  const [resend_cooldown, set_resend_cooldown] = useState(0)

  const [loading, set_loading] = useState(false)
  const [error,   set_error]   = useState<string | null>(
    __url_error === 'discord_token_failed'  ? 'Discord sign-in failed — try again'
    : __url_error === 'discord_user_failed' ? 'Could not fetch Discord profile'
    : __url_error === 'invalid_state'       ? 'OAuth state mismatch — please try again'
    : __url_error === 'account_banned'      ? 'This account has been suspended'
    : __url_error === 'account_create_failed' ? 'Could not create your account — please try again'
    : __url_error                           ? 'Discord error, please try again'
    : __url_verify === 'expired'            ? 'Verification link expired — sign in to send a new one'
    : __url_verify === 'email_conflict'     ? 'That email is already verified on another account'
    : __url_verify === 'invalid'            ? 'Verification link is invalid'
    : __url_verify === 'error'              ? 'Could not verify — please try again'
    : null,
  )
  const [notice, set_notice] = useState<string | null>(__url_verified ? 'Email verified — you can sign in now' : null)

  // - if already authenticated, skip login. - \\
  useEffect(() => {
    if (user && !__maintenance_login) router.replace('/dashboard')
  }, [user, router, __maintenance_login])

  // - tick the resend cooldown down to zero. re-arms each second; the early-return stops it at 0. - \\
  useEffect(() => {
    if (resend_cooldown <= 0) return
    const t = setTimeout(() => set_resend_cooldown(resend_cooldown - 1), 1000)
    return () => clearTimeout(t)
  }, [resend_cooldown])

  const reset_banners = () => { set_error(null); set_notice(null) }

  // - ?next= handoff from middleware (protected page hit without a session, e.g. landing CTA → /buy). - \\
  // - validated by __safe_redirect, so only same-origin relative paths are ever followed.              - \\
  const __next_dest = search_params.get('next')

  // !!! sign in — email + password !!! \\
  const handle_email_login = async (e: React.FormEvent) => {
    e.preventDefault()
    reset_banners()
    set_loading(true)
    try {
      const res  = await fetch('/api/v3/auth/sign-in', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password }) })
      const json = await res.json()
      if (res.ok) { window.location.href = __safe_redirect(__next_dest ?? json?.data?.redirect); return }
      if (json?.code === 'VERIFY_REQUIRED') { set_pending_email(email); set_view('check_email'); return }
      set_error(json?.error ?? 'Sign in failed')
    } catch {
      set_error('Network error, please try again')
    } finally {
      set_loading(false)
    }
  }

  // !!! sign in — login key fallback !!! \\
  const handle_key_login = async (e: React.FormEvent) => {
    e.preventDefault()
    if (api_key.length !== 32) return
    reset_banners()
    set_loading(true)
    try {
      const res  = await fetch('/api/v3/auth/sign-in', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ api_key }) })
      const json = await res.json()
      if (!res.ok) { set_error(json?.error ?? 'Sign in failed'); return }
      window.location.href = __safe_redirect(__next_dest ?? json?.data?.redirect)
    } catch {
      set_error('Network error, please try again')
    } finally {
      set_loading(false)
    }
  }

  // !!! sign up — step 1: validate fields, then slide to the ToS + captcha gate. !!! \\
  const go_to_tos = (e: React.FormEvent) => {
    e.preventDefault()
    if (!signup_ready) return
    reset_banners()
    set_turnstile_token(null)
    set_tos_flow('email')
    set_view('tos')
  }

  // !!! discord sign-up — finalize after ToS: create account + auto-join server + login. fired from the !!! \\
  // !!! ToS gate's "I agree" button when the user arrives post-OAuth (?discord_tos=1).                   !!! \\
  const handle_discord_complete = async () => {
    reset_banners()
    set_loading(true)
    try {
      const res  = await fetch('/api/v3/auth/by-discord/complete', { method: 'POST' })
      const json = await res.json()
      if (res.ok && json?.success) { window.location.href = __safe_redirect(__next_dest ?? json?.data?.redirect); return }
      set_error(json?.error ?? 'Could not complete sign-up — please continue with Discord again')
    } catch {
      set_error('Network error, please try again')
    } finally {
      set_loading(false)
    }
  }

  // !!! sign up — step 2: fired from the ToS gate after the user agrees + solves Turnstile. !!! \\
  const handle_signup = async () => {
    reset_banners()
    set_loading(true)
    try {
      const res  = await fetch('/api/v3/auth/sign-up', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password, username, accepted_tos: true, turnstile_token, referral_code: referral_code || undefined }) })
      const json = await res.json()
      if (!res.ok) {
        // - already-registered → its own screen (ad-reward "bypass" treatment), not a red banner. - \\
        if (json?.code === 'EMAIL_TAKEN') { set_view('email_taken'); return }
        // - captcha expired / failed → bounce back to the gate so they can re-solve. - \\
        if (json?.code === 'CAPTCHA_FAILED') set_turnstile_token(null)
        set_error(json?.error ?? 'Registration failed')
        return
      }
      set_pending_email(email)
      set_view('check_email')
    } catch {
      set_error('Network error, please try again')
    } finally {
      set_loading(false)
    }
  }

  // !!! forgot password — neutral response !!! \\
  const handle_forgot = async (e: React.FormEvent) => {
    e.preventDefault()
    reset_banners()
    set_loading(true)
    try {
      const res  = await fetch('/api/v3/auth/forgot-password', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: forgot_email }) })
      const json = await res.json()
      set_notice(json?.message ?? 'If an account exists for that email, a reset link is on its way')
      set_view('auth')
    } catch {
      set_error('Network error, please try again')
    } finally {
      set_loading(false)
    }
  }

  // !!! resend verification !!! \\
  const handle_resend = async () => {
    if (resend_cooldown > 0) return
    reset_banners()
    set_loading(true)
    try {
      const res  = await fetch('/api/v3/auth/resend-verification', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: pending_email }) })
      const json = await res.json()
      set_notice(json?.message ?? 'If that email still needs verification, a new link is on its way')
      set_resend_cooldown(60)
    } catch {
      set_error('Network error, please try again')
    } finally {
      set_loading(false)
    }
  }

  // - Discord OAuth start. if a referral code was typed/pre-filled, stash it in the __atmc__ref cookie - \\
  // - first (via /join) so it survives the OAuth round-trip and attributes at signup-complete.          - \\
  const handle_discord_login = async () => {
    if (referral_code) await fetch(`/join?ref=${encodeURIComponent(referral_code)}`).catch(() => {})
    window.location.href = api_url('/api/v3/auth/by-discord')
  }

  const signup_ready = email.length >= 3 && password.length >= 8 && username.length >= 3

  const heading = view === 'tos' ? 'Terms of Service'
                : view === 'forgot' ? 'Reset your password'
                : view === 'check_email' ? 'Check your inbox'
                : tab === 'signup' ? 'Create your account'
                : 'Welcome back'
  const subhead = view === 'tos' ? 'Review and accept to create your free account.'
                : view === 'forgot' ? "We'll email you a secure reset link."
                : view === 'check_email' ? 'One click in your inbox and you’re in.'
                : tab === 'signup' ? 'Create your free account in seconds.'
                : 'Sign in to your dashboard.'

  // - unique per-screen key so AnimatePresence runs an exit→enter slide on every transition between - \\
  // - sign in / sign up / login-key / forgot / check-email. - \\
  const screen_key = view !== 'auth' ? view : tab === 'signup' ? 'signup' : use_key ? 'login_key' : 'login_email'
  const screen_anim = {
    initial   : reduce_motion ? { opacity: 0 } : { opacity: 0, x: 14, filter: 'blur(4px)' },
    animate   : reduce_motion ? { opacity: 1 } : { opacity: 1, x: 0, filter: 'blur(0px)' },
    exit      : reduce_motion ? { opacity: 0 } : { opacity: 0, x: -10, filter: 'blur(4px)' },
    transition: { duration: reduce_motion ? 0.18 : 0.28, ease: [0.16, 1, 0.3, 1] as [number, number, number, number] },
  }

  return (
    <div
      className={`relative isolate h-dvh w-full overflow-hidden ${__page} ${__t_head}`}
      style={{ '--font-sans': "'SF Pro', ui-sans-serif, system-ui, sans-serif", fontSynthesis: 'none', letterSpacing: '-0.5px' } as React.CSSProperties}
      suppressHydrationWarning
    >
      {/* SPLIT — painting (right on desktop, top on mobile) + form panel (left/bottom). */}
      <div className="flex h-full w-full flex-col lg:flex-row-reverse">

        {/* !!! PAINTING HERO !!! */}
        <section
          style={__squircle}
          className="relative isolate shrink-0 w-full h-[32dvh] lg:h-auto lg:w-1/2 rounded-b-[40px] lg:rounded-b-none lg:rounded-tl-[52px] lg:rounded-bl-[52px] overflow-hidden select-none"
        >
          <Image src={public_asset_path('/assets/content/reward.bg.png')} alt="" fill priority quality={85} sizes="(min-width: 1024px) 50vw, 100vw" className="object-cover pointer-events-none" />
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

        {/* !!! FORM PANEL !!! */}
        <section className="flex flex-1 min-h-0 min-w-0 flex-col overflow-hidden">
          <div className="flex flex-1 min-h-0 flex-col overflow-y-auto scrollbar-hide px-6 sm:px-12 lg:px-16 py-8">
            <motion.div {...rise(0.12)} className="m-auto w-full max-w-[392px]">

              {/* ANIMATED BODY — heading + segmented + banners + form all slide together on every screen change. */}
              <AnimatePresence mode="wait" initial={false}>
                <motion.div key={screen_key} initial={screen_anim.initial} animate={screen_anim.animate} exit={screen_anim.exit} transition={screen_anim.transition}>

                  {view !== 'email_taken' && (
                    <div className="mb-6 space-y-1.5">
                      <h2 className="text-[24px] sm:text-[26px] font-medium tracking-[-1px]">{heading}</h2>
                      <p className={`text-[13.5px] ${__t_sub}`}>{subhead}</p>
                    </div>
                  )}

                  {/* EMAIL ALREADY REGISTERED — its own screen, ad-reward "bypass detected" treatment. */}
                  {view === 'email_taken' && (
                    <div>
                      <ConfoundedSquare size={50} color="currentColor" weight="Bold" className={__t_sub} aria-hidden />
                      <h2 className="mt-4 text-[20px] sm:text-[24px] font-medium tracking-[-1px]">Already registered</h2>
                      <p className={`mt-2 text-[15px] sm:text-[17px] ${__t_sub} max-w-[420px]`}>That email is already registered — sign in to your account instead.</p>
                      <div className="mt-7 space-y-2.5">
                        <Pill label="Go to sign in" loading={false} onClick={() => { set_tab('login'); set_view('auth'); reset_banners() }} withArrow />
                        <SoftLink onClick={() => { set_email(''); set_tab('signup'); set_view('auth'); reset_banners() }} subtle>Use a different email</SoftLink>
                      </div>
                    </div>
                  )}

                  {notice && <Banner tone="ok" text={notice} />}
                  {error && view !== 'auth' && <Banner tone="err" text={error} />}

                  {/* SEGMENTED — below the heading, inside the animated block so it slides with everything. */}
                  {view === 'auth' && <div className="mb-5"><Segmented tab={tab} on_change={t => { set_tab(t); reset_banners() }} /></div>}

                  {/* CHECK EMAIL */}
                  {view === 'check_email' && (
                    <div className="space-y-4">
                      <div className={`rounded-3xl p-5 ${__inset}`}>
                        <div className="mb-2 flex items-center gap-2.5">
                          <span className="grid h-9 w-9 place-items-center rounded-full bg-emerald-500/12 text-emerald-600 rdark:text-emerald-300"><Letter size={16} color="currentColor" /></span>
                          <span className="text-[14.5px] font-medium">Verification sent</span>
                        </div>
                        <p className={`text-[12.5px] leading-relaxed ${__t_sub}`}>We sent a link to <span className={__t_head}>{pending_email || 'your email'}</span>. Click it to activate your account, then sign in.</p>
                      </div>
                      <Pill label={resend_cooldown > 0 ? `Resend available in ${resend_cooldown}s` : 'Resend link'} loading={loading} disabled={resend_cooldown > 0} onClick={handle_resend} variant="soft" />
                      <SoftLink onClick={() => { set_view('auth'); set_tab('login'); reset_banners() }}>Back to sign in</SoftLink>
                    </div>
                  )}

                  {/* FORGOT */}
                  {view === 'forgot' && (
                    <form onSubmit={handle_forgot} className="space-y-4" suppressHydrationWarning>
                      <Field id="forgot_email" label="Email" Icon={Letter} type="email" value={forgot_email} onValue={set_forgot_email} placeholder="sixseven@gmail.com" autoComplete="email" />
                      <Pill type="submit" label="Send reset link" loading={loading} disabled={forgot_email.length < 3} />
                      <SoftLink onClick={() => { set_view('auth'); reset_banners() }}>Back to sign in</SoftLink>
                    </form>
                  )}

                  {/* LOGIN — email + password */}
                  {view === 'auth' && tab === 'login' && !use_key && (
                    <form onSubmit={handle_email_login} className="space-y-3.5" suppressHydrationWarning>
                      <Field id="email" label="Email" Icon={Letter} type="email" value={email} onValue={v => { set_email(v); set_error(null) }} placeholder="sixseven@gmail.com" autoComplete="username" invalid={!!error} />
                      <PasswordField id="password" label="Password" value={password} onValue={v => { set_password(v); set_error(null) }} placeholder="Your password" autoComplete="current-password" show={show_pw} onToggle={() => set_show_pw(v => !v)} invalid={!!error} error={error} />
                      <div className="-mt-1 flex justify-end">
                        <button type="button" className={`text-[11.5px] ${__t_faint} hover:${__t_head.split(' ')[0]} transition-colors`} onClick={() => { set_view('forgot'); set_forgot_email(email); reset_banners() }}>Forgot password?</button>
                      </div>
                      <Pill type="submit" label="Sign in" loading={loading} disabled={email.length < 3 || password.length < 1} withArrow />
                      <Divider />
                      <DiscordButton onClick={handle_discord_login} label="Continue with Discord" />
                      <SoftLink onClick={() => { set_use_key(true); reset_banners() }} subtle>Use a login key instead</SoftLink>
                    </form>
                  )}

                  {/* LOGIN — login key */}
                  {view === 'auth' && tab === 'login' && use_key && (
                    <form onSubmit={handle_key_login} className="space-y-3.5" suppressHydrationWarning>
                      <input type="text" name="username" value="lua-aegis" readOnly autoComplete="username" tabIndex={-1} aria-hidden style={{ position: 'absolute', width: 1, height: 1, opacity: 0, pointerEvents: 'none' }} />
                      <PasswordField id="api_key" inputName="password" label="Login key" Icon={Key} value={api_key} onValue={v => { set_api_key(v.replace(/\s/g, '').slice(0, 32)); set_error(null) }} placeholder="32-character login key" autoComplete="current-password" show={show_pw} onToggle={() => set_show_pw(v => !v)} invalid={!!error} error={error} hint={api_key.length > 0 ? `${api_key.length} / 32` : undefined} hintTone={api_key.length === 32 ? 'good' : 'muted'} />
                      <Pill type="submit" label="Sign in" loading={loading} disabled={api_key.length !== 32} withArrow />
                      <SoftLink onClick={() => { set_use_key(false); reset_banners() }} subtle>Use email and password</SoftLink>
                    </form>
                  )}

                  {/* SIGNUP — email/password form (top) + Discord below. both routes pass the ToS gate first. */}
                  {view === 'auth' && tab === 'signup' && (
                    <form onSubmit={go_to_tos} className="space-y-3.5" suppressHydrationWarning>
                      <Field id="su_email" label="Email" Icon={Letter} type="email" value={email} onValue={v => { set_email(v); set_error(null) }} placeholder="sixseven@gmail.com" autoComplete="username" invalid={!!error} />
                      <Field id="su_username" label="Username" Icon={User} value={username} onValue={v => set_username(v.replace(/[^A-Za-z0-9_]/g, '').slice(0, 32))} placeholder="LuaAegisOnTop" autoComplete="nickname" />
                      <PasswordField id="su_password" label="Password" value={password} onValue={set_password} placeholder="At least 8 characters" autoComplete="new-password" show={show_pw} onToggle={() => set_show_pw(v => !v)} hint={password.length > 0 && password.length < 8 ? `${password.length} / 8 minimum` : undefined} hintTone="bad" />
                      <Field id="su_referral" label="Referral code (optional)" Icon={Gift} value={referral_code} onValue={v => set_referral_code(v.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 16))} placeholder="Got an invite code? Paste it" autoComplete="off" hint={referral_code ? 'Bonus obfuscations + 15% off your first plan' : undefined} hintTone="good" />
                      {error && <p className="text-[11px] text-red-500/80">{error}</p>}
                      <Pill type="submit" label="Continue" loading={false} disabled={!signup_ready} withArrow />
                      <Divider />
                      <DiscordButton onClick={handle_discord_login} label="Continue with Discord" />
                    </form>
                  )}

                  {/* TOS + TURNSTILE GATE (sign-up step 2) */}
                  {view === 'tos' && (
                    <div className="space-y-4">
                      <ScrollShadow hideScrollBar className="max-h-[40dvh]">
                        <p className={`mb-3 text-[11px] ${__t_faint}`}>Last updated {__terms_doc.updated}</p>
                        {__terms_doc.intro?.map((b, i) => <LegalBlock key={`intro-${i}`} block={b} />)}
                        <div className="mt-4 space-y-5">
                          {__terms_doc.sections.map(s => <LegalSection key={s.id} section={s} />)}
                        </div>
                      </ScrollShadow>

                      {tos_flow === 'discord' ? (
                        <>
                          <p className={`text-[11.5px] ${__t_sub}`}>Clicking below confirms you've read and agree to these Terms. Your account will be created and you'll be added to our Discord.</p>
                          <Pill label="I agree — create account" loading={loading} onClick={handle_discord_complete} withArrow />
                        </>
                      ) : (
                        <>
                          <p className={`text-[11.5px] ${__t_sub}`}>Clicking below confirms you've read and agree to these Terms, and completes the captcha to prove you're human.</p>
                          {__turnstile_configured && (
                            <TurnstileWidget on_token={set_turnstile_token} className="w-full" />
                          )}
                          <Pill
                            label="I agree — create account"
                            loading={loading}
                            disabled={__turnstile_configured && !turnstile_token}
                            onClick={handle_signup}
                            withArrow
                          />
                        </>
                      )}
                      <SoftLink onClick={() => { set_view('auth'); set_tab('signup'); reset_banners() }}>Back</SoftLink>
                    </div>
                  )}

                </motion.div>
              </AnimatePresence>
            </motion.div>
          </div>
        </section>
      </div>
    </div>
  )
}

/**
 * @description page export — Suspense wrapper so useSearchParams works during prerender.
 * @returns {JSX.Element}
 */
export default function LoginPage() {
  return (
    <Suspense>
      <LoginPageInner />
    </Suspense>
  )
}

// !!! FORM PRIMITIVES (plain inputs, theme-aware) !!! \\

interface field_props {
  id           : string
  label        : string
  Icon        ?: React.ComponentType<{ size?: number; color?: string }>
  type        ?: string
  value        : string
  onValue      : (v: string) => void
  placeholder ?: string
  autoComplete?: string
  invalid     ?: boolean
  error       ?: string | null
  hint        ?: string
  hintTone    ?: 'good' | 'bad' | 'muted'
  inputName   ?: string
}

function Field({ id, label, Icon = Letter, type = 'text', value, onValue, placeholder, autoComplete, invalid, error, hint, hintTone, inputName }: field_props) {
  return (
    <div className="w-full">
      <Label htmlFor={id} className={`mb-1.5 block text-[11px] font-medium ${__t_sub}`}>{label}</Label>
      <div className="relative">
        <span className={`pointer-events-none absolute left-3.5 top-1/2 z-10 -translate-y-1/2 ${__t_faint}`}><Icon size={15} color="currentColor" /></span>
        <Input
          id={id} name={inputName ?? id} variant="secondary" fullWidth type={type} value={value} onChange={e => onValue(e.target.value)}
          placeholder={placeholder} autoComplete={autoComplete} spellCheck={false}
          className={`!h-[48px] !rounded-2xl !pl-10 !pr-3.5 !text-[14px] ${invalid ? '!border-red-500/50' : ''}`}
        />
      </div>
      {hint && <p className={`mt-1.5 text-[11px] ${hintTone === 'good' ? 'text-emerald-600 rdark:text-emerald-400' : hintTone === 'bad' ? 'text-red-500/80' : __t_faint}`}>{hint}</p>}
      {error && <p className="mt-1.5 text-[11px] text-red-500/80">{error}</p>}
    </div>
  )
}

interface password_field_props extends field_props { show: boolean; onToggle: () => void }

function PasswordField({ id, label, Icon = LockPassword, value, onValue, placeholder, autoComplete, invalid, error, hint, hintTone, inputName, show, onToggle }: password_field_props) {
  return (
    <div className="w-full">
      <Label htmlFor={id} className={`mb-1.5 block text-[11px] font-medium ${__t_sub}`}>{label}</Label>
      <div className="relative">
        <span className={`pointer-events-none absolute left-3.5 top-1/2 z-10 -translate-y-1/2 ${__t_faint}`}><Icon size={15} color="currentColor" /></span>
        <Input
          id={id} name={inputName ?? id} variant="secondary" fullWidth type={show ? 'text' : 'password'} value={value} onChange={e => onValue(e.target.value)}
          placeholder={placeholder} autoComplete={autoComplete} spellCheck={false}
          className={`!h-[48px] !rounded-2xl !pl-10 !pr-11 !text-[14px] ${invalid ? '!border-red-500/50' : ''}`}
        />
        <button type="button" tabIndex={-1} aria-label={show ? 'Hide' : 'Show'} onClick={onToggle} className={`absolute right-2 top-1/2 z-10 grid h-7 w-7 -translate-y-1/2 place-items-center rounded-lg ${__t_faint} transition-colors hover:bg-black/5 rdark:hover:bg-white/10`}>
          {show ? <Eye size={15} color="currentColor" /> : <EyeClosed size={15} color="currentColor" />}
        </button>
      </div>
      {hint && <p className={`mt-1.5 text-[11px] ${hintTone === 'good' ? 'text-emerald-600 rdark:text-emerald-400' : hintTone === 'bad' ? 'text-red-500/80' : __t_faint}`}>{hint}</p>}
      {error && <p className="mt-1.5 text-[11px] text-red-500/80">{error}</p>}
    </div>
  )
}

// - primary CTA — press feedback (scale on :active) + blurred label/spinner crossfade + arrow nudge. - \\
function Pill({ label, loading, type = 'button', disabled, withArrow, onClick, variant }: { label: string; loading: boolean; type?: 'submit' | 'button'; disabled?: boolean; withArrow?: boolean; onClick?: () => void; variant?: 'soft' }) {
  return (
    <button
      type={type} onClick={onClick} disabled={disabled || loading}
      className={`group relative flex h-12 w-full items-center justify-center rounded-full text-[14px] font-medium transition-[transform,background-color,color,opacity] duration-150 ${__ease_cls} active:scale-[0.97] disabled:pointer-events-none disabled:opacity-50 ${variant === 'soft' ? __pill_soft : __pill}`}
    >
      <AnimatePresence mode="wait" initial={false}>
        {loading ? (
          <motion.span
            key="spin" {...__btn_swap}
            className="h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent opacity-70"
          />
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

function DiscordButton({ onClick, label }: { onClick: () => void; label: string }) {
  return (
    <button type="button" onClick={onClick} className={`flex h-12 w-full items-center justify-center gap-2 rounded-full bg-[#5865F2] text-[13.5px] font-medium text-white transition-[transform,background-color] duration-150 ${__ease_cls} hover:bg-[#4752c4] active:scale-[0.97]`}>
      <DiscordIcon />{label}
    </button>
  )
}

function Segmented({ tab, on_change }: { tab: 'login' | 'signup'; on_change: (t: 'login' | 'signup') => void }) {
  return (
    <div className={`flex rounded-full p-1 ${__inset}`}>
      {(['login', 'signup'] as const).map(t => (
        <button
          key={t} type="button" onClick={() => on_change(t)}
          className={`flex-1 rounded-full py-2 text-[13px] font-medium transition-[transform,background-color,color,box-shadow] duration-200 ${__ease_cls} active:scale-[0.97] ${tab === t ? 'bg-white text-[#1b1b1b] shadow-[0_1px_3px_rgba(0,0,0,0.12)] rdark:bg-white/[0.14] rdark:text-white' : `${__t_sub} hover:text-[#1b1b1b] rdark:hover:text-white/80`}`}
        >
          {t === 'login' ? 'Sign in' : 'Sign up'}
        </button>
      ))}
    </div>
  )
}

function Divider() {
  return (
    <div className="flex items-center gap-3 py-0.5">
      <span className="h-px flex-1 bg-black/[0.08] rdark:bg-white/[0.08]" /><span className={`text-[11px] ${__t_faint}`}>or</span><span className="h-px flex-1 bg-black/[0.08] rdark:bg-white/[0.08]" />
    </div>
  )
}

function Banner({ tone, text }: { tone: 'ok' | 'err'; text: string }) {
  const cls = tone === 'ok'
    ? 'border-emerald-500/25 bg-emerald-500/[0.08] text-emerald-700 rdark:text-emerald-300/90'
    : 'border-red-500/25 bg-red-500/[0.08] text-red-600 rdark:text-red-300/90'
  return <div className={`mb-4 rounded-2xl border px-3.5 py-2.5 text-[12px] ${cls}`}>{text}</div>
}

function SoftLink({ children, onClick, subtle }: { children: React.ReactNode; onClick: () => void; subtle?: boolean }) {
  return (
    <button type="button" onClick={onClick} className={`block w-full text-center text-[11.5px] transition-[transform,color] duration-150 ${__ease_cls} active:scale-[0.98] ${subtle ? `${__t_faint} hover:text-[#6c6c6c] rdark:hover:text-white/55` : `${__t_sub} hover:text-[#1b1b1b] rdark:hover:text-white/80`}`}>
      {children}
    </button>
  )
}

// - inline copy renderer — expands **bold** + [text](href), the SAME way the /terms page does, so the - \\
// - ToS reads identically here. theme-aware (light-first + rdark:) to match the ad-reward legal panel.  - \\
function render_inline(text: string): React.ReactNode {
  const pattern = /\*\*(.+?)\*\*|\[(.+?)\]\((.+?)\)/g
  const nodes: React.ReactNode[] = []
  let last = 0
  for (const m of text.matchAll(pattern)) {
    const idx = m.index ?? 0
    if (idx > last) nodes.push(text.slice(last, idx))
    if (m[1] !== undefined) {
      nodes.push(<strong key={idx} className="font-medium text-[#1b1b1b] rdark:text-white">{m[1]}</strong>)
    } else {
      nodes.push(<a key={idx} href={m[3]} className="text-emerald-600 underline underline-offset-2 rdark:text-emerald-400">{m[2]}</a>)
    }
    last = idx + m[0].length
  }
  if (last < text.length) nodes.push(text.slice(last))
  return nodes
}

// - one ToS block (paragraph or bullet list), ad-reward LegalDocBody styling (light-first + rdark:). - \\
function LegalBlock({ block }: { block: legal_block }) {
  if (block.kind === 'list') {
    return <ul className="mt-2 list-disc space-y-1 pl-4 text-[13px] leading-relaxed text-[#6c6c6c] marker:opacity-40 rdark:text-white/55">{block.items.map((it, i) => <li key={i}>{render_inline(it)}</li>)}</ul>
  }
  return <p className="mt-2 text-[13px] leading-relaxed text-[#6c6c6c] rdark:text-white/55">{render_inline(block.content)}</p>
}

// - one numbered section + its subsections, mirroring the /terms hierarchy + numbering. - \\
function LegalSection({ section }: { section: legal_section }) {
  return (
    <section>
      <h3 className="text-[14px] font-medium text-[#2c2c2c] rdark:text-white/85"><span className="tabular-nums text-[#a8a8a8] rdark:text-white/40">{section.number}.</span> {section.title}</h3>
      {section.blocks.map((b, i) => <LegalBlock key={i} block={b} />)}
      {section.subsections?.map(sub => (
        <div key={sub.id} className="mt-3 pl-2.5">
          <h4 className="text-[13px] font-medium text-[#2c2c2c] rdark:text-white/80"><span className="tabular-nums text-[#a8a8a8] rdark:text-white/40">{sub.number}</span> {sub.title}</h4>
          {sub.blocks.map((b, i) => <LegalBlock key={i} block={b} />)}
        </div>
      ))}
    </section>
  )
}

// - discord logo icon - \\
function DiscordIcon() {
  return (
    <svg width="16" height="12" viewBox="0 0 20 16" fill="none" aria-hidden>
      <path d="M16.93 1.33A16.5 16.5 0 0 0 12.87.02c-.18.32-.4.75-.54 1.09a15.27 15.27 0 0 0-4.64 0A11.4 11.4 0 0 0 7.13.02 16.46 16.46 0 0 0 3.06 1.34 17.47 17.47 0 0 0 .05 12.2a16.65 16.65 0 0 0 5.1 2.6 12.46 12.46 0 0 0 1.07-1.77 10.8 10.8 0 0 1-1.68-.82c.14-.1.28-.21.41-.32a11.84 11.84 0 0 0 10.1 0c.13.11.27.22.41.32-.54.32-1.1.6-1.69.82.31.63.66 1.22 1.07 1.77a16.6 16.6 0 0 0 5.1-2.6 17.44 17.44 0 0 0-3.01-10.87ZM6.68 10.01c-1 0-1.82-.93-1.82-2.07 0-1.15.8-2.08 1.82-2.08 1.01 0 1.83.93 1.82 2.08 0 1.14-.81 2.07-1.82 2.07Zm6.64 0c-1 0-1.82-.93-1.82-2.07 0-1.15.8-2.08 1.82-2.08 1.01 0 1.83.93 1.82 2.08 0 1.14-.8 2.07-1.82 2.07Z" fill="currentColor"/>
    </svg>
  )
}
