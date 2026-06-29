'use client'

// - password-reset page — public, token carried in ?token=. posts to /api/v3/auth/reset-password. - \\
import { useState, Suspense }  from 'react'
import { useSearchParams }     from 'next/navigation'
import { Eye, EyeClosed,
         LockPassword }        from '@solar-icons/react'
import { LoadingButton }       from '@hui-component/button'
import { Input, TextField }    from '@hui-component/input'
import { Label, FieldError,
         Description }         from '@heroui/react'

/**
 * @description reset-password form. validates a matching new password client-side, then posts the
 *   token + new password. on success shows a confirmation with a link back to sign in.
 * @returns {JSX.Element}
 */
function ResetInner() {
  const search_params = useSearchParams()
  const token         = search_params.get('token') ?? ''

  const [password, set_password] = useState('')
  const [confirm,  set_confirm]  = useState('')
  const [show_pw,  set_show_pw]  = useState(false)
  const [loading,  set_loading]  = useState(false)
  const [done,     set_done]     = useState(false)
  const [error,    set_error]    = useState<string | null>(token ? null : 'This reset link is invalid or incomplete')

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!token) return
    if (password !== confirm) { set_error('Passwords do not match'); return }
    set_loading(true)
    set_error(null)
    try {
      const res  = await fetch('/api/v3/auth/reset-password', {
        method : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body   : JSON.stringify({ token, new_password: password }),
      })
      const json = await res.json()
      if (!res.ok) { set_error(json?.error ?? 'Could not reset your password'); return }
      set_done(true)
    } catch {
      set_error('Network error, please try again')
    } finally {
      set_loading(false)
    }
  }

  return (
    <div className="login-mobile-glow min-h-screen bg-[#0e0e10] flex flex-col relative overflow-hidden" suppressHydrationWarning>
      <div className="hidden sm:block pointer-events-none absolute top-0 left-[58%] -translate-x-1/2 w-[520px] h-[320px] rounded-full bg-[#4ade80]/[0.07] blur-[120px]" />

      <div className="flex-1 flex items-center justify-center px-4 py-10">
        <div className="w-full max-w-[400px] space-y-6">
          <div className="space-y-1 px-1">
            <h1 className="text-[22px] font-medium text-white/90" style={{ letterSpacing: '-0.55px' }}>Reset password</h1>
            <p className="text-[13px] text-white/30">Choose a new password for your account</p>
          </div>

          {done ? (
            <div className="w-full space-y-4">
              <div className="rounded-2xl border border-emerald-500/25 bg-emerald-500/[0.06] px-3.5 py-3 text-[12.5px] text-emerald-300/90">
                Your password has been updated. You can sign in with it now.
              </div>
              <a href="/login" className="block w-full text-center rounded-2xl bg-white/[0.04] hover:bg-white/[0.07] border border-white/[0.06] py-2.5 text-[13px] text-white/80 transition-colors">Back to sign in</a>
            </div>
          ) : (
            <form onSubmit={submit} className="w-full space-y-3" suppressHydrationWarning>
              {error && <div className="rounded-2xl border border-red-500/25 bg-red-500/[0.06] px-3.5 py-2.5 text-[12px] text-red-300/90">{error}</div>}

              <TextField name="new_password" variant="secondary" className="w-full">
                <Label className="text-[11px] text-foreground/35">New password</Label>
                <div className="relative">
                  <span className="absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none text-white/20"><LockPassword size={14} color="currentColor" /></span>
                  <Input type={show_pw ? 'text' : 'password'} value={password} onChange={e => { set_password((e as React.ChangeEvent<HTMLInputElement>).target.value); set_error(null) }} placeholder="At least 8 characters" autoComplete="new-password" className="w-full pl-9 pr-10" />
                  <button type="button" tabIndex={-1} aria-label={show_pw ? 'Hide password' : 'Show password'} onClick={() => set_show_pw(v => !v)} className="absolute right-1.5 top-1/2 -translate-y-1/2 flex items-center justify-center h-7 w-7 text-white/20 hover:text-white/50 transition-colors">
                    {show_pw ? <Eye size={15} color="currentColor" /> : <EyeClosed size={15} color="currentColor" />}
                  </button>
                </div>
                {password.length > 0 && password.length < 8 && <Description className="text-red-400/80">{password.length} / 8 minimum</Description>}
              </TextField>

              <TextField name="confirm_password" variant="secondary" className="w-full">
                <Label className="text-[11px] text-foreground/35">Confirm password</Label>
                <div className="relative">
                  <span className="absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none text-white/20"><LockPassword size={14} color="currentColor" /></span>
                  <Input type={show_pw ? 'text' : 'password'} value={confirm} onChange={e => { set_confirm((e as React.ChangeEvent<HTMLInputElement>).target.value); set_error(null) }} placeholder="Re-enter your password" autoComplete="new-password" className="w-full pl-9" />
                </div>
                {confirm.length > 0 && confirm !== password && <FieldError>Passwords do not match</FieldError>}
              </TextField>

              <LoadingButton type="submit" variant="secondary" className="w-full !text-white/80" is_pending={loading} isDisabled={loading || !token || password.length < 8 || password !== confirm}>Update password</LoadingButton>
              <a href="/login" className="block w-full text-center text-[12px] text-white/30 hover:text-white/60 transition-colors">Back to sign in</a>
            </form>
          )}
        </div>
      </div>
    </div>
  )
}

/**
 * @description page export — Suspense wrapper so useSearchParams works during prerender.
 * @returns {JSX.Element}
 */
export default function ResetPasswordPage() {
  return (
    <Suspense>
      <ResetInner />
    </Suspense>
  )
}
