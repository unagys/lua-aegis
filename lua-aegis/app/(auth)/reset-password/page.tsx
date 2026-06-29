'use client'

// - password-reset page — public, token carried in ?token=. posts to /api/v3/auth/reset-password.       - \\
// - shares the /login split via AuthShell so it reads identically.                                       - \\
import { useState, Suspense } from 'react'
import { useSearchParams }    from 'next/navigation'
import { AuthShell, AuthHeading, AuthPill, AuthSoftLink, AuthPasswordField } from '../_auth_shell'

function ResetInner() {

  const token = useSearchParams().get('token') ?? ''

  const [password, set_password] = useState('')
  const [confirm,  set_confirm]  = useState('')
  const [show_pw,  set_show_pw]  = useState(false)
  const [loading,  set_loading]  = useState(false)
  const [done,     set_done]     = useState(false)
  const [error,    set_error]    = useState<string | null>(token ? null : 'This reset link is invalid or incomplete.')

  const submit = async (e: React.FormEvent) => {

    e.preventDefault()
    if (!token) return
    if (password !== confirm) { set_error('Passwords do not match'); return }
    set_loading(true)
    set_error(null)
    try {
      const res  = await fetch('/api/v3/auth/reset-password', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token, new_password: password }) })
      const json = await res.json()
      if (!res.ok) { set_error(json?.error ?? 'Could not reset your password'); return }
      set_done(true)
    } catch {
      set_error('Network error, please try again')
    } finally {
      set_loading(false)
    }

  }

  if (done) {
    return (
      <>
        <AuthHeading title="Password updated" subtitle="You can sign in with your new password now." />
        <AuthPill label="Back to sign in" loading={false} onClick={() => { window.location.href = '/login' }} withArrow />
      </>
    )
  }

  return (
    <>
      <AuthHeading title="Reset password" subtitle="Choose a new password for your account." />
      {error && <p className="mb-4 text-[12px] text-red-500/80">{error}</p>}
      <form onSubmit={submit} className="space-y-3.5" suppressHydrationWarning>
        <AuthPasswordField id="new_password" label="New password" value={password} onValue={v => { set_password(v); set_error(null) }} placeholder="At least 8 characters" autoComplete="new-password" show={show_pw} onToggle={() => set_show_pw(v => !v)} hint={password.length > 0 && password.length < 8 ? `${password.length} / 8 minimum` : undefined} hintBad />
        <AuthPasswordField id="confirm_password" label="Confirm password" value={confirm} onValue={v => { set_confirm(v); set_error(null) }} placeholder="Re-enter your password" autoComplete="new-password" show={show_pw} onToggle={() => set_show_pw(v => !v)} hint={confirm.length > 0 && confirm !== password ? 'Passwords do not match' : undefined} hintBad />
        <AuthPill type="submit" label="Update password" loading={loading} disabled={!token || password.length < 8 || password !== confirm} withArrow />
        <AuthSoftLink href="/login" subtle>Back to sign in</AuthSoftLink>
      </form>
    </>
  )

}

/**
 * @description page export — Suspense wrapper so useSearchParams works during prerender.
 * @returns {JSX.Element}
 */
export default function ResetPasswordPage() {
  return (
    <AuthShell>
      <Suspense fallback={null}>
        <ResetInner />
      </Suspense>
    </AuthShell>
  )
}
