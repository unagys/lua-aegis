'use client'

// - dashboard banner shown to a not-yet-secured account (no password / unverified email). while       - \\
// - secured=false the middleware softener makes the dashboard read-only, so this points the user at    - \\
// - /onboarding/secure to finish. self-contained: reads its own /auth/me so it doesn't couple to the   - \\
// - session provider shape.                                                                            - \\
import { useState, useEffect } from 'react'
import { ShieldWarning }       from '@solar-icons/react'

/**
 * @description renders nothing for a secured account; otherwise a read-only notice linking to the
 *   "secure your account" wizard.
 * @returns {JSX.Element | null}
 */
export function OnboardingBanner() {
  const [show, set_show] = useState(false)

  useEffect(() => {
    let active = true
    fetch('/api/v3/auth/me', { credentials: 'include' })
      .then(r => (r.ok ? r.json() : null))
      .then(json => { if (active && json?.data?.secured === false) set_show(true) })
      .catch(() => { /* non-fatal — banner just stays hidden */ })
    return () => { active = false }
  }, [])

  if (!show) return null

  return (
    <div className="mb-5 rounded-2xl border border-amber-500/25 bg-amber-500/[0.06] px-4 py-3 flex items-center gap-3">
      <span className="text-amber-300/90 shrink-0"><ShieldWarning size={18} color="currentColor" /></span>
      <div className="flex-1 min-w-0">
        <p className="text-[13px] text-amber-100/90 font-medium">Your account is read-only</p>
        <p className="text-[12px] text-amber-100/50">Set a password and verify your email to unlock changes.</p>
      </div>
      <a href="/onboarding/secure" className="shrink-0 rounded-xl bg-amber-400/90 hover:bg-amber-400 text-[#0e0e10] text-[12.5px] font-medium px-3.5 py-2 transition-colors">Secure account</a>
    </div>
  )
}
