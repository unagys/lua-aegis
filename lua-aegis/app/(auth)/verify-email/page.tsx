'use client'

// - email-verification CONFIRM page. opened from the verification email link (a plain GET that does NOT - \\
// - consume the token); the "Confirm email" button POSTs to /api/v3/auth/verify-email to consume it —   - \\
// - keeping the single-use token alive through email-scanner / link-preview prefetches. shares the       - \\
// - /login split via AuthShell so it reads identically.                                                  - \\
import { Suspense, useState } from 'react'
import { useSearchParams }    from 'next/navigation'
import { AuthShell, AuthHeading, AuthPill, AuthSoftLink } from '../_auth_shell'

function VerifyEmailInner() {

  const token = useSearchParams().get('token') ?? ''
  const [loading, set_loading] = useState(false)
  const [error,   set_error]   = useState<string | null>(token ? null : 'This verification link is missing its token.')

  const confirm = async () => {

    set_loading(true)
    set_error(null)
    try {
      const res  = await fetch('/api/v3/auth/verify-email', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token }) })
      const json = await res.json().catch(() => null)
      if (res.ok && json?.success) { window.location.href = '/verified'; return }
      set_error(json?.error ?? 'Could not verify your email — please try again.')
    } catch {
      set_error('Network error — please try again.')
    } finally {
      set_loading(false)
    }

  }

  return (
    <>
      <AuthHeading title="Confirm your email" subtitle="Click below to verify this address and activate your LuaAegis account." />
      {error && <p className="mb-4 text-[12px] text-red-500/80">{error}</p>}
      <div className="space-y-2.5">
        <AuthPill label="Confirm email" loading={loading} disabled={!token} onClick={confirm} withArrow />
        <AuthSoftLink href="/login" subtle>Back to sign in</AuthSoftLink>
      </div>
    </>
  )

}

/**
 * @description /verify-email — public confirm screen reached from the verification email link.
 * @returns {JSX.Element}
 */
export default function VerifyEmailPage() {
  return (
    <AuthShell>
      <Suspense fallback={null}>
        <VerifyEmailInner />
      </Suspense>
    </AuthShell>
  )
}
