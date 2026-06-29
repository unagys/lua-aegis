'use client'

// - forced-migration onboarding — a legacy Discord / login-key account secures itself here by setting - \\
// - an email + password and verifying the email. while unsecured the dashboard is read-only (the       - \\
// - middleware softener blocks mutations), so this page is the escape hatch.                            - \\
import { useState, useEffect } from 'react'
import { Eye, EyeClosed, LockPassword,
         Letter }              from '@solar-icons/react'
import { LoadingButton }       from '@hui-component/button'
import { Input, TextField }    from '@hui-component/input'
import { Label, FieldError,
         Description }         from '@heroui/react'
import { csrf_fetch }          from '@/lib/utils'

type phase = 'loading' | 'set_password' | 'verify_email'

/**
 * @description onboarding "secure your account" wizard. on mount it reads the session to decide whether
 *   the user still needs to set a password (set_password) or has set one and only needs to verify their
 *   email (verify_email); an already-secured account is bounced to the dashboard.
 * @returns {JSX.Element}
 */
export default function OnboardingSecurePage() {
  const [phase,   set_phase]   = useState<phase>('loading')
  const [email,   set_email]   = useState('')
  const [password, set_password] = useState('')
  const [confirm, set_confirm] = useState('')
  const [show_pw, set_show_pw] = useState(false)
  const [loading, set_loading] = useState(false)
  const [error,   set_error]   = useState<string | null>(null)
  const [notice,  set_notice]  = useState<string | null>(null)

  useEffect(() => {
    let active = true
    ;(async () => {
      try {
        const res = await fetch('/api/v3/auth/me?withdetails=true', { credentials: 'include' })
        if (!res.ok) { window.location.href = '/login'; return }
        const json = await res.json()
        if (!active) return
        const data    = json?.data ?? {}
        const account = data.account ?? {}
        if (data.secured === true) { window.location.href = '/dashboard'; return }
        set_email(account.email ?? data.email ?? '')
        set_phase(account.password_set && !account.email_verified ? 'verify_email' : 'set_password')
      } catch {
        if (active) window.location.href = '/login'
      }
    })()
    return () => { active = false }
  }, [])

  const submit_credentials = async (e: React.FormEvent) => {
    e.preventDefault()
    if (password !== confirm) { set_error('Passwords do not match'); return }
    set_loading(true)
    set_error(null)
    try {
      const res  = await csrf_fetch('/api/v3/me/credentials', {
        method : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body   : JSON.stringify({ email, password }),
      })
      const json = await res.json()
      if (!res.ok) { set_error(json?.error ?? 'Could not save your credentials'); return }
      set_notice(null)
      set_phase('verify_email')
    } catch {
      set_error('Network error, please try again')
    } finally {
      set_loading(false)
    }
  }

  const resend = async () => {
    set_loading(true)
    set_error(null)
    try {
      const res  = await fetch('/api/v3/auth/resend-verification', {
        method : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body   : JSON.stringify({ email }),
      })
      const json = await res.json()
      set_notice(json?.message ?? 'If that email still needs verification, a new link is on its way')
    } catch {
      set_error('Network error, please try again')
    } finally {
      set_loading(false)
    }
  }

  const sign_out = async () => {
    try { await fetch('/api/v3/auth/sign-out', { method: 'POST', credentials: 'include' }) } catch { /* redirect regardless */ }
    window.location.href = '/login'
  }

  return (
    <div className="login-mobile-glow min-h-screen bg-[#0e0e10] flex flex-col relative overflow-hidden" suppressHydrationWarning>
      <div className="hidden sm:block pointer-events-none absolute top-0 left-[58%] -translate-x-1/2 w-[520px] h-[320px] rounded-full bg-[#4ade80]/[0.07] blur-[120px]" />

      <div className="flex-1 flex items-center justify-center px-4 py-10">
        <div className="w-full max-w-[400px] space-y-6">
          <div className="space-y-1 px-1">
            <h1 className="text-[22px] font-medium text-white/90" style={{ letterSpacing: '-0.55px' }}>Secure your account</h1>
            <p className="text-[13px] text-white/30">Set a password and verify your email to continue</p>
          </div>

          {notice && <div className="rounded-2xl border border-emerald-500/25 bg-emerald-500/[0.06] px-3.5 py-2.5 text-[12px] text-emerald-300/90">{notice}</div>}
          {error  && <div className="rounded-2xl border border-red-500/25 bg-red-500/[0.06] px-3.5 py-2.5 text-[12px] text-red-300/90">{error}</div>}

          {phase === 'loading' && <div className="text-[13px] text-white/30 px-1">Loading…</div>}

          {phase === 'set_password' && (
            <form onSubmit={submit_credentials} className="w-full space-y-3" suppressHydrationWarning>
              <TextField name="email" variant="secondary" className="w-full">
                <Label className="text-[11px] text-foreground/35">Email</Label>
                <div className="relative">
                  <span className="absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none text-white/20"><Letter size={14} color="currentColor" /></span>
                  <Input type="email" value={email} onChange={e => { set_email((e as React.ChangeEvent<HTMLInputElement>).target.value); set_error(null) }} placeholder="you@example.com" autoComplete="email" className="w-full pl-9" />
                </div>
              </TextField>

              <TextField name="password" variant="secondary" className="w-full">
                <Label className="text-[11px] text-foreground/35">Password</Label>
                <div className="relative">
                  <span className="absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none text-white/20"><LockPassword size={14} color="currentColor" /></span>
                  <Input type={show_pw ? 'text' : 'password'} value={password} onChange={e => { set_password((e as React.ChangeEvent<HTMLInputElement>).target.value); set_error(null) }} placeholder="At least 8 characters" autoComplete="new-password" className="w-full pl-9 pr-10" />
                  <button type="button" tabIndex={-1} aria-label={show_pw ? 'Hide password' : 'Show password'} onClick={() => set_show_pw(v => !v)} className="absolute right-1.5 top-1/2 -translate-y-1/2 flex items-center justify-center h-7 w-7 text-white/20 hover:text-white/50 transition-colors">
                    {show_pw ? <Eye size={15} color="currentColor" /> : <EyeClosed size={15} color="currentColor" />}
                  </button>
                </div>
                {password.length > 0 && password.length < 8 && <Description className="text-red-400/80">{password.length} / 8 minimum</Description>}
              </TextField>

              <TextField name="confirm" variant="secondary" className="w-full">
                <Label className="text-[11px] text-foreground/35">Confirm password</Label>
                <div className="relative">
                  <span className="absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none text-white/20"><LockPassword size={14} color="currentColor" /></span>
                  <Input type={show_pw ? 'text' : 'password'} value={confirm} onChange={e => { set_confirm((e as React.ChangeEvent<HTMLInputElement>).target.value); set_error(null) }} placeholder="Re-enter your password" autoComplete="new-password" className="w-full pl-9" />
                </div>
                {confirm.length > 0 && confirm !== password && <FieldError>Passwords do not match</FieldError>}
              </TextField>

              <LoadingButton type="submit" variant="secondary" className="w-full !text-white/80" is_pending={loading} isDisabled={loading || email.length < 3 || password.length < 8 || password !== confirm}>Save and verify</LoadingButton>
              <button type="button" className="block w-full text-center text-[12px] text-white/30 hover:text-white/60 transition-colors" onClick={sign_out}>Sign out</button>
            </form>
          )}

          {phase === 'verify_email' && (
            <div className="w-full space-y-4">
              <div className="rounded-2xl border border-white/[0.06] bg-white/[0.02] p-5 space-y-2">
                <div className="flex items-center gap-2 text-white/90 text-[14px] font-medium"><Letter size={16} color="currentColor" /> Check your email</div>
                <p className="text-[12.5px] text-white/40 leading-relaxed">We sent a verification link to <span className="text-white/70">{email || 'your email'}</span>. Click it to finish securing your account — the dashboard unlocks automatically once verified.</p>
              </div>
              <LoadingButton type="button" variant="secondary" className="w-full !text-white/80" is_pending={loading} isDisabled={loading} onPress={resend}>Resend link</LoadingButton>
              <button type="button" className="block w-full text-center text-[12px] text-white/30 hover:text-white/60 transition-colors" onClick={sign_out}>Sign out</button>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
