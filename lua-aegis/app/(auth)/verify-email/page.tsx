'use client'

// - email-verification CONFIRM page. the link in the verification email opens THIS page (a plain GET     - \\
// - that does NOT consume the token); the user's button click POSTs to /api/v3/auth/verify-email to      - \\
// - actually consume it. that keeps the single-use token alive through email-scanner / link-preview      - \\
// - prefetches (which only ever GET) — fixing both the "link already used" confusion and the scanner-    - \\
// - auto-verify pre-hijacking vector. light-first + theme-aware (rdark:), matching the auth surfaces.    - \\
import { Suspense, useState } from 'react'
import { useSearchParams }    from 'next/navigation'
import { AegisLogo }          from '@/components/icons/aegis_logo'

type verify_phase = 'idle' | 'loading' | 'done' | 'error'

function VerifyEmailInner() {

  const token = useSearchParams().get('token') ?? ''
  const [phase,   set_phase]   = useState<verify_phase>(token ? 'idle' : 'error')
  const [message, set_message] = useState<string>(token ? '' : 'This verification link is missing its token.')

  const confirm = async () => {

    set_phase('loading')
    try {
      const res  = await fetch('/api/v3/auth/verify-email', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token }) })
      const json = await res.json().catch(() => null)
      if (res.ok && json?.success) {
        // - hand off to the "All done!" screen, which shows the success state + redirects to sign-in. - \\
        window.location.href = '/verified'
        return
      }
      set_message(json?.error ?? 'Could not verify your email — please try again.')
      set_phase('error')
    } catch {
      set_message('Network error — please try again.')
      set_phase('error')
    }

  }

  return (
    <div className="w-full max-w-[400px] rounded-[28px] border border-black/[0.07] bg-white p-9 text-center shadow-[0_24px_70px_-34px_rgba(0,0,0,0.32)] rdark:border-white/[0.08] rdark:bg-[#141416]">

      <div className="mb-7 flex items-center justify-center gap-2.5">
        <AegisLogo className="h-7 w-6 text-[#1b1b1b] rdark:text-white" />
        <span className="text-[19px] font-semibold tracking-[-0.02em] text-[#1b1b1b] rdark:text-white">LuaAegis</span>
      </div>

      {phase === 'done' ? (
        <>
          <h1 className="text-[22px] font-medium tracking-[-0.5px] text-[#1b1b1b] rdark:text-white">Email verified</h1>
          <p className="mt-2 text-[13.5px] text-[#6c6c6c] rdark:text-white/55">Taking you to sign in…</p>
        </>
      ) : phase === 'error' ? (
        <>
          <h1 className="text-[22px] font-medium tracking-[-0.5px] text-[#1b1b1b] rdark:text-white">Couldn&apos;t verify</h1>
          <p className="mt-2 text-[13.5px] leading-relaxed text-[#6c6c6c] rdark:text-white/55">{message}</p>
          <a href="/login" className="mt-6 inline-flex h-11 w-full items-center justify-center rounded-full bg-black/[0.05] text-[14px] font-medium text-[#1b1b1b] transition-colors hover:bg-black/[0.08] rdark:bg-white/[0.08] rdark:text-white rdark:hover:bg-white/[0.12]">Back to sign in</a>
        </>
      ) : (
        <>
          <h1 className="text-[22px] font-medium tracking-[-0.5px] text-[#1b1b1b] rdark:text-white">Confirm your email</h1>
          <p className="mt-2 text-[13.5px] leading-relaxed text-[#6c6c6c] rdark:text-white/55">Click below to verify this address and activate your LuaAegis account.</p>
          <button
            onClick ={confirm}
            disabled={phase === 'loading'}
            className="mt-6 inline-flex h-11 w-full items-center justify-center rounded-full bg-[#2d2d2d] text-[14px] font-medium text-white transition-colors hover:bg-[#262626] disabled:opacity-50 rdark:bg-white rdark:text-[#1a1a1a] rdark:hover:bg-white/90"
          >
            {phase === 'loading' ? 'Verifying…' : 'Confirm email'}
          </button>
        </>
      )}

    </div>
  )

}

/**
 * @description /verify-email — public confirm screen reached from the verification email link.
 * @returns {JSX.Element}
 */
export default function VerifyEmailPage() {

  return (
    <div
      className="grid min-h-dvh w-full place-items-center bg-white px-6 rdark:bg-[#0e0e0e]"
      style={{ '--font-sans': "'Cursor Gothic', ui-sans-serif, system-ui, sans-serif", letterSpacing: '-0.5px' } as React.CSSProperties}
      suppressHydrationWarning
    >
      <Suspense fallback={null}>
        <VerifyEmailInner />
      </Suspense>
    </div>
  )

}
