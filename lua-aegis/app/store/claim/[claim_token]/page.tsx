'use client'

// - public claim page. shows the minted key for a completed order (token in the URL is the auth).      - \\
// - login-split panel so the buyer's last step reads like the rest of the surface.                     - \\

import { useEffect, useState } from 'react'
import { useParams }           from 'next/navigation'
import { CheckCircle }         from '@solar-icons/react'
import { AuthHeading, AuthPill,
         __t_faint }           from '@/app/(auth)/_auth_shell'

const __inset  = 'bg-black/[0.04] rdark:bg-white/[0.06]'
const __t_head = 'text-[#1b1b1b] rdark:text-white'

/**
 * @description claim page — fetches and reveals the key for a paid order.
 * @returns {JSX.Element}
 */
export default function ClaimPage() {

  const params = useParams()
  const token  = typeof params.claim_token === 'string' ? params.claim_token : ''

  const [loading, set_loading] = useState(true)
  const [key,     set_key]     = useState<string | null>(null)
  const [is_test, set_is_test] = useState(false)
  const [copied,  set_copied]  = useState(false)

  useEffect(() => {
    if (!token) return
    fetch(`/api/v3/store/claim/${token}`)
      .then(r => r.json())
      .then(json => {
        if (!json.success) return
        set_key(json.data.key as string)
        set_is_test(json.data.test === true)
      })
      .catch(() => {})
      .finally(() => set_loading(false))
  }, [token])

  const copy = () => {
    if (!key) return
    navigator.clipboard?.writeText(key).then(() => {
      set_copied(true)
      setTimeout(() => set_copied(false), 1500)
    }).catch(() => {})
  }

  if (loading) return (
    <div className="animate-pulse space-y-3">
      <div className={`h-7 w-48 rounded-full ${__inset}`} />
      <div className={`h-4 w-64 rounded-full ${__inset}`} />
      <div className={`mt-6 h-[104px] w-full rounded-3xl ${__inset}`} />
    </div>
  )

  if (!key) return (
    <AuthHeading title="Key not found" subtitle="This link is invalid, or the payment hasn’t been confirmed yet." />
  )

  return (
    <div>
      <AuthHeading title="Your key is ready" subtitle="Copy it and paste it into the script when prompted." />

      {/* - a key from a rehearsal works, but it came from a test purchase — the buyer should never - */}
      {/* - discover that later. - */}
      {is_test && (
        <div className="mb-4 rounded-2xl border border-sky-500/25 bg-sky-500/[0.08] px-3.5 py-2.5 text-[12px] text-sky-700 rdark:text-sky-300/90">
          Test order — this key came from a test purchase, not a real payment.
        </div>
      )}

      <div className={`rounded-3xl p-5 ${__inset}`}>
        <div className="mb-2 flex items-center gap-2.5">
          <span className="grid h-9 w-9 place-items-center rounded-full bg-emerald-500/12 text-emerald-600 rdark:text-emerald-300">
            <CheckCircle size={16} color="currentColor" />
          </span>
          <span className={`text-[14.5px] font-medium ${__t_head}`}>Payment confirmed</span>
        </div>
        <code className={`block break-all rounded-2xl bg-black/[0.04] px-3.5 py-3 text-center font-mono text-[13px] ${__t_head} rdark:bg-white/[0.06]`}>{key}</code>
      </div>

      <div className="mt-4">
        <AuthPill label={copied ? 'Copied' : 'Copy key'} loading={false} onClick={copy} />
      </div>

      <p className={`mt-4 text-center text-[11px] ${__t_faint}`}>
        Keep this key safe. Bookmark this page to view it again later.
      </p>
    </div>
  )

}
