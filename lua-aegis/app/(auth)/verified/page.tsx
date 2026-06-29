'use client'

// - email-verification success screen ("All done!"). reached after the /verify-email confirm POST       - \\
// - succeeds. shares the /login split via AuthShell; auto-redirects to /login after 3s (the user isn't  - \\
// - signed in yet — verification doesn't mint a session).                                                - \\
import { useEffect }   from 'react'
import { CheckCircle } from '@solar-icons/react'
import { AuthShell, __t_sub } from '../_auth_shell'

const __redirect_ms = 3000

/**
 * @description /verified — "All done!" confirmation, then bounces to /login.
 * @returns {JSX.Element}
 */
export default function VerifiedPage() {

  useEffect(() => {
    const t = setTimeout(() => { window.location.href = '/login' }, __redirect_ms)
    return () => clearTimeout(t)
  }, [])

  return (
    <AuthShell>
      <div className="mb-6 grid h-14 w-14 place-items-center rounded-full bg-emerald-500/12 text-emerald-600 rdark:text-emerald-300">
        <CheckCircle size={30} color="currentColor" weight="Bold" />
      </div>
      <h2 className="text-[26px] sm:text-[30px] font-medium tracking-[-1px]">All done!</h2>
      <p className={`mt-2 text-[13.5px] ${__t_sub}`}>Your email is verified. Taking you to sign in…</p>
    </AuthShell>
  )

}
