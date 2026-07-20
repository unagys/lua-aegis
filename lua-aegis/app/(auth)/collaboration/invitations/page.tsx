'use client'

// - collaboration invitation "redeem" page. shares the /login split via AuthShell so it reads exactly   - \\
// - like sign-in / the ad-reward surfaces (painting hero + panel, theme-aware, Cursor Gothic). on a      - \\
// - successful accept it shows a success state and auto-redirects to /dashboard after a 5s countdown.     - \\
import { Suspense, useCallback, useEffect, useState } from 'react'
import { useSearchParams }                            from 'next/navigation'
import { csrf_fetch }                                 from '@/lib/utils'
import { CheckCircle, UsersGroupRounded,
         DangerTriangle }                             from '@solar-icons/react'
import { AuthShell, AuthHeading, AuthPill,
         AuthSoftLink, __t_sub, __t_faint }           from '@/app/(auth)/_auth_shell'

interface invitation_preview {
  workspace_name: string
  email         : string
  expires_at    : string
  accepted      : boolean
  revoked       : boolean
}

const __redirect_secs = 5

/**
 * @description /collaboration/invitations?token= — review, accept, or decline a single-use collaboration
 *   invitation. accept → success screen → auto-redirect to /dashboard after a 5-second countdown.
 * @returns {JSX.Element}
 */
function CollaborationRedeem() {

  const params = useSearchParams()
  const token  = params.get('token') ?? ''

  const [preview,      set_preview]      = useState<invitation_preview | null>(null)
  const [error,        set_error]        = useState<string | null>(null)
  const [needs_auth,   set_needs_auth]   = useState(false)
  const [is_loading,   set_is_loading]   = useState(true)
  const [is_accepting, set_is_accepting] = useState(false)
  const [is_declining, set_is_declining] = useState(false)
  const [accepted,     set_accepted]     = useState(false)
  const [countdown,    set_countdown]    = useState(__redirect_secs)

  // - where /login should bounce back to after auth (same-origin relative path, token preserved). - \\
  const __back_to     = `/collaboration/invitations?token=${encodeURIComponent(token)}`
  const sign_in_href  = `/login?next=${encodeURIComponent(__back_to)}`
  const sign_up_href  = `/login?tab=signup&next=${encodeURIComponent(__back_to)}`

  useEffect(() => {
    if (!token) { set_error('Invitation token is missing'); set_is_loading(false); return }
    fetch(`/api/v3/collaboration/invitations/${encodeURIComponent(token)}`)
      .then(async response => ({ response, json: await response.json().catch(() => null) }))
      .then(({ response, json }) => {
        if (response.ok) set_preview(json.data)
        else if (response.status === 401) set_needs_auth(true)
        else set_error(json?.error ?? 'Invitation not found')
      })
      .catch(() => set_error('Could not load this invitation'))
      .finally(() => set_is_loading(false))
  }, [token])

  // - success countdown → hard redirect so middleware + SSR pick up the freshly-set workspace cookie. - \\
  useEffect(() => {
    if (!accepted) return
    if (countdown <= 0) { window.location.href = '/dashboard'; return }
    const timer = setTimeout(() => set_countdown(current => current - 1), 1000)
    return () => clearTimeout(timer)
  }, [accepted, countdown])

  const accept = useCallback(async (): Promise<void> => {
    set_is_accepting(true)
    set_error(null)
    try {
      const response = await csrf_fetch(`/api/v3/collaboration/invitations/${encodeURIComponent(token)}`, { method: 'POST' })
      const json     = await response.json().catch(() => null)
      if (response.ok) set_accepted(true)
      else if (response.status === 401) set_needs_auth(true)
      else set_error(json?.error ?? 'Could not accept this invitation')
    } catch {
      set_error('Network error — please try again')
    } finally {
      set_is_accepting(false)
    }
  }, [token])

  const decline = useCallback(async (): Promise<void> => {
    set_is_declining(true)
    set_error(null)
    try {
      const response = await csrf_fetch(`/api/v3/collaboration/invitations/${encodeURIComponent(token)}`, { method: 'DELETE' })
      const json     = await response.json().catch(() => null)
      if (response.ok) window.location.href = '/dashboard'
      else { set_error(json?.error ?? 'Could not decline this invitation'); set_is_declining(false) }
    } catch {
      set_error('Network error — please try again')
      set_is_declining(false)
    }
  }, [token])

  const is_expired    = preview != null && new Date(preview.expires_at).getTime() <= Date.now()
  const is_actionable = preview != null && !preview.accepted && !preview.revoked && !is_expired

  // - SUCCESS - \\
  if (accepted) {
    return (
      <AuthShell>
        <div className="mb-6 grid h-14 w-14 place-items-center rounded-full bg-emerald-500/12 text-emerald-600 rdark:text-emerald-300">
          <CheckCircle size={30} color="currentColor" weight="Bold" />
        </div>
        <h2 className="text-[26px] sm:text-[30px] font-medium tracking-[-1px]">You&apos;re in!</h2>
        <p className={`mt-2 text-[13.5px] ${__t_sub}`}>
          You&apos;ve joined {preview?.workspace_name ?? 'the workspace'}. Taking you to your dashboard in {countdown}s…
        </p>
        <div className="mt-7">
          <AuthPill label="Go to dashboard now" loading={false} withArrow onClick={() => { window.location.href = '/dashboard' }} />
        </div>
      </AuthShell>
    )
  }

  // - LOADING - \\
  if (is_loading) {
    return (
      <AuthShell>
        <div className="mb-6 grid h-14 w-14 place-items-center rounded-full bg-black/[0.04] rdark:bg-white/[0.06]">
          <span className="h-5 w-5 animate-spin rounded-full border-2 border-current border-t-transparent opacity-40" />
        </div>
        <AuthHeading title="Loading invitation…" subtitle="Just a moment." />
      </AuthShell>
    )
  }

  // - NOT SIGNED IN — offer sign in / sign up, then bounce back to this invitation. - \\
  if (needs_auth) {
    return (
      <AuthShell>
        <div className="mb-6 grid h-14 w-14 place-items-center rounded-full bg-black/[0.04] text-[#1b1b1b] rdark:bg-white/[0.06] rdark:text-white">
          <UsersGroupRounded size={28} color="currentColor" weight="Bold" />
        </div>
        <AuthHeading title="You&apos;re invited to collaborate" subtitle="Sign in or create an account to review and accept this invitation." />
        <div className="space-y-3">
          <AuthPill label="Sign in"           loading={false} withArrow onClick={() => { window.location.href = sign_in_href }} />
          <AuthPill label="Create an account" loading={false} variant="soft" onClick={() => { window.location.href = sign_up_href }} />
        </div>
        <p className={`mt-4 text-center text-[11.5px] ${__t_faint}`}>Use the same email address this invitation was sent to.</p>
      </AuthShell>
    )
  }

  // - ERROR / UNAVAILABLE - \\
  if (!is_actionable) {
    return (
      <AuthShell>
        <div className="mb-6 grid h-14 w-14 place-items-center rounded-full bg-amber-500/12 text-amber-600 rdark:text-amber-300">
          <DangerTriangle size={28} color="currentColor" weight="Bold" />
        </div>
        <AuthHeading
          title   ="Invitation unavailable"
          subtitle={
            error
              ?? (preview?.accepted ? 'This invitation has already been accepted.'
                : preview?.revoked  ? 'This invitation was revoked by the workspace owner.'
                : is_expired        ? 'This invitation has expired.'
                : 'This invitation could not be found.')
          }
        />
        <div className="mt-7">
          <AuthPill label="Go to dashboard" loading={false} withArrow onClick={() => { window.location.href = '/dashboard' }} />
        </div>
      </AuthShell>
    )
  }

  // - READY TO REDEEM - \\
  return (
    <AuthShell>
      <div className="mb-6 grid h-14 w-14 place-items-center rounded-full bg-black/[0.04] text-[#1b1b1b] rdark:bg-white/[0.06] rdark:text-white">
        <UsersGroupRounded size={28} color="currentColor" weight="Bold" />
      </div>

      <AuthHeading title={`Join ${preview!.workspace_name}`} subtitle={`You were invited as ${preview!.email}.`} />

      <div className="mb-6 rounded-2xl bg-black/[0.03] px-4 py-3 rdark:bg-white/[0.05]">
        <p className={`text-[12px] ${__t_faint}`}>Invitation expires</p>
        <p className={`mt-0.5 text-[13.5px] ${__t_sub}`}>
          {new Date(preview!.expires_at).toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })}
        </p>
      </div>

      {error && <p className="mb-4 text-[12px] text-red-500/80">{error}</p>}

      <div className="space-y-3">
        <AuthPill label="Accept invitation" loading={is_accepting} withArrow disabled={is_declining} onClick={() => void accept()} />
        <AuthPill label={is_declining ? 'Declining…' : 'Decline'} loading={false} variant="soft" disabled={is_accepting || is_declining} onClick={() => void decline()} />
        <AuthSoftLink onClick={() => { window.location.href = '/dashboard' }} subtle>Not now — go to dashboard</AuthSoftLink>
      </div>
    </AuthShell>
  )

}

/**
 * @description page wrapper — useSearchParams requires a Suspense boundary under Next 16.
 * @returns {JSX.Element}
 */
export default function CollaborationInvitationPage() {
  return (
    <Suspense fallback={null}>
      <CollaborationRedeem />
    </Suspense>
  )
}
