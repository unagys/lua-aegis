'use client'

// - post-payment return page. the gateway redirects the buyer here; we poll the order status until the   - \\
// - webhook completes it, then hand over the claim link. login-split panel, same rhythm as /buy.         - \\

import { Suspense, useEffect, useState }               from 'react'
import { useParams, useSearchParams }               from 'next/navigation'
import { AuthHeading, AuthPill, AuthSoftLink,
         __t_faint }                                from '@/app/(auth)/_auth_shell'

type phase = 'checking' | 'ready' | 'pending' | 'failed'

const __inset = 'bg-black/[0.04] rdark:bg-white/[0.06]'

// - ~60s of polling before we hand the buyer a "still processing" screen. - \\
const __max_tries   = 30
const __poll_delay  = 2000

/**
 * @description gateway return page — polls the order until the webhook marks it complete.
 * @returns {JSX.Element}
 */
function ReturnPageInner() {

  const params  = useParams()
  const search  = useSearchParams()
  const account = typeof params.account_uuid === 'string' ? params.account_uuid : ''
  const ref     = search?.get('ref') ?? ''

  const [phase, set_phase] = useState<phase>('checking')
  const [claim, set_claim] = useState<string | null>(null)
  // - bumping this restarts the poll loop; the "check again" button is the only writer. - \\
  const [attempt, set_attempt] = useState(0)

  // - a missing account or order ref is knowable at render time, so it is derived rather than pushed - \\
  // - into state from the effect. `state` is what the markup below switches on.                      - \\
  const invalid = !account || !ref
  const state   = invalid ? 'failed' : phase

  // - the whole loop lives inside the effect so its timer, cancel flag and try counter are scoped to - \\
  // - one run. a buyer who navigates away mid-poll can no longer leave a timer writing state into an - \\
  // - unmounted page, and a change of order ref tears the old chain down instead of racing it.       - \\
  useEffect(() => {

    if (invalid) return

    let cancelled = false
    let timer: ReturnType<typeof setTimeout> | null = null
    let tries = 0

    const run = async () => {

      try {
        const res  = await fetch(`/api/v3/store/s/${account}/status`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ order_ref: ref }) })
        const json = await res.json()
        if (cancelled) return
        if (json.success && json.data.status === 'completed' && json.data.claim_url) {
          set_claim(json.data.claim_url as string); set_phase('ready'); return
        }
        // - terminal non-paid states: stop polling and tell the buyer straight instead of spinning forever. - \\
        if (json.success && (json.data.status === 'failed' || json.data.status === 'refunded')) { set_phase('failed'); return }
      } catch { /* - keep polling - */ }

      if (cancelled) return
      tries += 1
      if (tries >= __max_tries) { set_phase('pending'); return }
      timer = setTimeout(run, __poll_delay)

    }

    run()

    return () => {
      cancelled = true
      if (timer) clearTimeout(timer)
    }

  }, [account, ref, attempt, invalid])

  // - auto-forward to the key once ready. - \\
  useEffect(() => { if (state === 'ready' && claim) window.location.href = claim }, [state, claim])

  if (state === 'checking') return (
    <div>
      <div className={`mb-6 grid h-12 w-12 place-items-center rounded-full ${__inset}`}>
        <span className="h-5 w-5 animate-spin rounded-full border-2 border-current border-t-transparent opacity-40" />
      </div>
      <AuthHeading title="Confirming your payment" subtitle="This only takes a moment — please don’t close this page." />
    </div>
  )

  if (state === 'ready') return (
    <div>
      <AuthHeading title="Payment confirmed" subtitle="Taking you to your key…" />
      {claim && <AuthSoftLink href={claim}>Open my key</AuthSoftLink>}
    </div>
  )

  if (state === 'pending') return (
    <div>
      <AuthHeading title="Still processing" subtitle="Your payment is going through. The key is issued automatically — this page will pick it up." />
      <AuthPill label="Check again" loading={false} variant="soft" onClick={() => { set_phase('checking'); set_attempt(a => a + 1) }} />
      <p className={`mt-4 text-center text-[11px] ${__t_faint}`}>Safe to close — your key stays available on the claim link we issue.</p>
    </div>
  )

  return (
    <AuthHeading title="Payment not completed" subtitle="This order didn’t go through, or it was refunded — no key was issued. If money left your account, it’ll be reversed by the payment provider." />
  )

}

/**
 * @description page export — Suspense wrapper so useSearchParams works during prerender.
 * @returns {JSX.Element}
 */
export default function ReturnPage() {

  return (
    <Suspense>
      <ReturnPageInner />
    </Suspense>
  )

}
