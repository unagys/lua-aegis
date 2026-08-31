'use client'

// - /buy checkout — login-styled AuthShell split. the panel swaps between the tier picker and a       - \\
// - PayPal result screen (success / error / cancelled / confirming), same "switch the panel, keep the - \\
// - painting" pattern as login. PayPal redirects back here (?paypal=…) so capture + the result icon    - \\
// - happen on this page.                                                                               - \\
// -                                                                                                     - \\
// - NOTE: subscription mode + term selection are temporarily removed (see commented blocks below).     - \\
// - checkout is a single one-time 1-month purchase at the discounted monthly price.                    - \\
import { useState, useEffect, useRef } from 'react'
import { useRouter, useSearchParams }  from 'next/navigation'
import { api_url, csrf_fetch }          from '@/lib/utils'
import { useSession }                  from '@/components/layout/layout_components'
import { plan_label, plan_rank,
         plan_value }                  from '@/lib/plan_limits'
import { PLAN_PRICING }                from '@/lib/pricing'
import type { billable_plan }          from '@/lib/pricing'
import type { account_plan }           from '@/models'
import { AuthShell, AuthHeading,
         AuthPill, AuthSoftLink,
         __t_sub, __t_faint }          from '@/app/(auth)/_auth_shell'
import { ArrowRight, Crown, CheckCircle,
         CloseCircle, InfoCircle }     from '@solar-icons/react'

const __inset     = 'bg-black/[0.04] rdark:bg-white/[0.06]'
const __ease_cls  = 'ease-[cubic-bezier(0.32,0.72,0,1)]'

// - one-time purchase is a fixed 1-month grant now that term selection is retired. - \\
const __MONTHS = 1

// - extend only opens this close to expiry — mirrors the server gate (plan_math.EXTEND_WINDOW_DAYS). - \\
const __EXTEND_WINDOW_DAYS = 3
const __SECONDS_PER_DAY    = 86_400

/**
 * @description short deterministic date label (forced en-US so SSR and client render identically).
 * @param {number} unix - unix seconds
 * @returns {string}
 */
function __fmt_day(unix: number): string {
  return new Date(unix * 1000).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
}

type __status = 'idle' | 'loading' | 'error'
type __result = 'capturing' | 'success' | 'error' | 'cancelled'

const __PLANS: { plan: billable_plan; perk: string }[] = [
  { plan: 'pro',      perk: '2,000 keys · unlimited obfuscation · REST API' },
  { plan: 'pro_plus', perk: '15,000 keys · 25 scripts · higher API limits'  },
  { plan: 'max',      perk: 'Unlimited scripts · no API limit · priority'   },
]

/**
 * @description login-styled purchase panel with an inline PayPal result screen.
 * @returns {JSX.Element}
 */
export function BuyCheckout() {

  const router = useRouter()
  const search = useSearchParams()
  const { user, refresh_user } = useSession()

  // - current plan from the JWT role (member = free; legacy enterprise → max). drives the "Current"  - \\
  // - badge + the Extend/Upgrade/Continue label without needing a separate account fetch.             - \\
  const __current_plan = (user?.role === 'enterprise' ? 'max' : user?.role === 'member' ? 'free' : (user?.role ?? 'free')) as account_plan

  const [plan,   set_plan]    = useState<billable_plan>('pro_plus')
  const [status, set_status]  = useState<__status>('idle')
  const [error,  set_error]   = useState('')

  // - PayPal return result state (drives the result panel). null = show the picker. - \\
  const [result,     set_result]     = useState<__result | null>(null)
  const [result_msg, set_result_msg] = useState('')
  const __handled = useRef(false)

  const price = PLAN_PRICING[plan]

  // - purchase lock, mirrored from the server gate: a paid plan with more than 3 days left can't     - \\
  // - EXTEND (same tier) yet — but UPGRADES to a higher tier are open any time, with the remaining    - \\
  // - days value-converted onto the new plan. free + expired accounts can always purchase.            - \\
  const __now_s    = Math.floor(Date.now() / 1000)
  const __exp      = user?.exp_unix ?? 0
  const __has_time = plan_value(__current_plan) > 0 && __exp > __now_s
  const __opens_at = __has_time ? __exp - (__EXTEND_WINDOW_DAYS * __SECONDS_PER_DAY) : 0
  const __selected_is_upgrade = plan_rank(plan) > plan_rank(__current_plan)
  const __locked   = __opens_at > __now_s && !__selected_is_upgrade

  // - upgrade conversion preview — mirrors the server's upgrade_converted_days (PRICE ratio, so the  - \\
  // - conversion is money-neutral). non-billable current plans (free / legacy) convert nothing.       - \\
  const __cur_price      = PLAN_PRICING[__current_plan as billable_plan]?.usd ?? 0
  const __remaining_days = __has_time ? Math.floor((__exp - __now_s) / __SECONDS_PER_DAY) : 0
  const __converted_days = __selected_is_upgrade && __has_time && __cur_price > 0
    ? Math.floor(((__exp - __now_s) / __SECONDS_PER_DAY) * (__cur_price / PLAN_PRICING[plan].usd))
    : 0

  // - reconcile the redirect back from PayPal. one-time: ?paypal=return&token=<orderId> → capture. - \\
  useEffect(() => {

    if (__handled.current) return
    const flow = search.get('paypal')
    if (!flow) return
    __handled.current = true

    if (flow === 'cancel') {
      set_result('cancelled')
      set_result_msg('Checkout was cancelled. You haven’t been charged.')
      const reference = search.get('token')
      if (reference) {
        void (async () => {
          await fetch('/api/v3/auth/me', { credentials: 'include' }).catch(() => null)
          await csrf_fetch('/api/v3/billing/checkout/cancel', {
            method : 'POST',
            headers: { 'Content-Type': 'application/json' },
            body   : JSON.stringify({ reference }),
          }).catch(() => null)
        })()
      }
      return
    }

    if (flow === 'sub_return') {
      set_result('success')
      set_result_msg('Subscription started. Your plan activates once PayPal confirms the first payment.')
      return
    }

    if (flow !== 'return') return

    const order_id = search.get('token')
    if (!order_id) { set_result('error'); set_result_msg('Missing order reference.'); return }
    set_result('capturing')

    ;(async () => {
      // - prime the in-memory CSRF token: a HARD navigation back from PayPal starts with no token, so - \\
      // - the first mutating call 403s "Invalid CSRF token". /auth/me issues a fresh X-CSRF-Token that  - \\
      // - the global fetch interceptor captures before we POST the capture. a 401 here = not logged in  - \\
      // - → send them to /login instead of showing a payment error.                                     - \\
      const me = await fetch('/api/v3/auth/me', { credentials: 'include' }).catch(() => null)
      if (me && me.status === 401) { window.location.href = '/login'; return }

      const __attempt = async () => {
        const res  = await csrf_fetch('/api/v3/billing/checkout/capture', {
          method : 'POST',
          headers: { 'Content-Type': 'application/json' },
          body   : JSON.stringify({ order_id }),
        })
        const body = await res.json() as { success?: boolean; data?: { plan?: string }; error?: string }
        return { status: res.status, body }
      }

      try {
        let { status: st, body } = await __attempt()
        // - one retry if the token was still stale (the interceptor heals it on the failed attempt). - \\
        if (!body.success && (body.error ?? '').toLowerCase().includes('csrf')) {
          ({ status: st, body } = await __attempt())
        }
        if (st === 401) { window.location.href = '/login'; return }

        if (body.success && body.data?.plan) {
          // - refresh the cached session so the topbar plan chip repaints with the new tier. - \\
          refresh_user().catch(() => {})
          set_result('success')
          set_result_msg(`You're now on ${plan_label(body.data.plan as billable_plan)}.`)
        } else {
          set_result('error')
          set_result_msg(body.error ?? 'We couldn’t confirm your payment. If you were charged, it will apply shortly.')
        }
      } catch {
        set_result('error')
        set_result_msg('We couldn’t confirm your payment. If you were charged, it will apply shortly.')
      }
    })()

  }, [search, refresh_user])

  /**
   * @description clear the result and return to the tier picker (also strips the ?paypal params).
   * @returns {void}
   */
  function __reset_to_picker(): void {
    __handled.current = false
    set_result(null)
    set_result_msg('')
    router.replace('/buy')
  }

  /**
   * @description create the one-time order server-side then redirect to PayPal to approve. a 401 means
   *   the session isn't valid → send the user to /login rather than surfacing an error.
   * @returns {Promise<void>}
   */
  async function __buy(): Promise<void> {

    if (!user?.sub) { window.location.href = '/login'; return }
    set_status('loading')
    set_error('')

    try {
      // - subscription branch temporarily removed. to re-enable, POST /api/v3/billing/subscription/  - \\
      // - create with { plan } when a subscription mode is selected.                                   - \\
      const res  = await csrf_fetch('/api/v3/billing/checkout/create', {
        method : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body   : JSON.stringify({ plan, months: __MONTHS }),
      })
      if (res.status === 401) { window.location.href = '/login'; return }
      const json = await res.json() as { success?: boolean; data?: { approve_url?: string }; error?: string; code?: string }

      if (json.success && json.data?.approve_url) {
        window.location.href = json.data.approve_url
        return
      }

      set_status('error')
      set_error(json.error ?? 'Could not start checkout. Please try again.')
    } catch {
      set_status('error')
      set_error('Something went wrong. Please try again.')
    }

  }

  if (!user && !result && !search.get('paypal')) {
    const discord_href = api_url('/api/v3/auth/by-discord?return=%2Fbuy')

    return (
      <AuthShell>
        <AuthHeading title="Connect Discord to continue" subtitle="Connect Discord before checkout so your account and purchase stay linked." />

        <p className={`text-[13px] leading-relaxed ${__t_sub}`}>
          You’ll return here after Discord authorization, then choose an IDR-priced plan and continue to PayPal.
        </p>

        <a
          href={discord_href}
          className="mt-7 flex h-12 w-full items-center justify-center gap-2 rounded-full bg-[#5865F2] text-[13.5px] font-medium text-white hover:bg-[#4752c4]"
        >
          Connect Discord
          <ArrowRight size={15} color="currentColor" weight="Linear" aria-hidden />
        </a>

        <div className="mt-4">
          <AuthSoftLink onClick={() => router.push('/pricing')} subtle>Back to pricing</AuthSoftLink>
        </div>
      </AuthShell>
    )
  }

  // - RESULT PANEL — icon + heading + message + actions, left-aligned. - \\
  if (result) {
    const spec = {
      capturing: { ring: `${__inset} text-[#6c6c6c] rdark:text-white/60`, title: 'Confirming payment', sub: 'Hang tight — we’re finalizing your purchase.' },
      success  : { ring: 'bg-emerald-500/12 text-emerald-600 rdark:text-emerald-400', title: 'Payment confirmed', sub: result_msg },
      error    : { ring: 'bg-red-500/12 text-red-500', title: 'Payment not confirmed', sub: result_msg },
      cancelled: { ring: `${__inset} text-[#6c6c6c] rdark:text-white/60`, title: 'Checkout cancelled', sub: result_msg },
    }[result]

    return (
      <AuthShell>
        <div className="flex flex-col">
          <div className={`mb-5 grid h-16 w-16 place-items-center rounded-3xl ${spec.ring}`}>
            {result === 'capturing' && <span className="h-7 w-7 animate-spin rounded-full border-2 border-current border-t-transparent opacity-70" />}
            {result === 'success'   && <CheckCircle size={32} weight="Bold" />}
            {result === 'error'     && <CloseCircle  size={32} weight="Bold" />}
            {result === 'cancelled' && <InfoCircle   size={32} weight="Bold" />}
          </div>

          <h2 className="text-[24px] sm:text-[26px] font-medium tracking-[-1px]">{spec.title}</h2>
          <p className={`mt-1.5 max-w-[320px] text-[13.5px] leading-relaxed ${__t_sub}`}>{spec.sub}</p>

          <div className="mt-7 w-full space-y-2.5">
            {result === 'success' ? (
              <>
                <AuthPill label="Back to billing" loading={false} onClick={() => router.push('/settings/billing')} withArrow />
                <AuthSoftLink onClick={__reset_to_picker} subtle>Buy another plan</AuthSoftLink>
              </>
            ) : result === 'capturing' ? null : (
              <>
                <AuthPill label={result === 'error' ? 'Try again' : 'Back to plans'} loading={false} onClick={__reset_to_picker} withArrow />
                <AuthSoftLink onClick={() => router.push('/settings/billing')} subtle>Back to billing</AuthSoftLink>
              </>
            )}
          </div>
        </div>
      </AuthShell>
    )
  }

  // - PICKER PANEL - \\
  return (
    <AuthShell>

      <AuthHeading title="Choose your plan" subtitle="Prices are listed in Indonesian rupiah (IDR). PayPal is available while local checkout is being activated." />

      {/* - Subscription mode temporarily removed. To bring it back, restore a One-time / Subscription - */}
      {/* - segmented toggle here and the subscription branch in __buy().                               - */}

      {/* - plan cards (discounted IDR price + struck-through original) - */}
      <div className="space-y-2.5">
        {__PLANS.map(({ plan: p, perk }) => {
          const selected   = plan === p
          const is_current = __current_plan === p
          const pr         = PLAN_PRICING[p]
          return (
            <button
              key      ={p}
              onClick  ={() => set_plan(p)}
              className={`w-full rounded-3xl border p-4 text-left transition-[border-color,background-color] duration-150 ${__ease_cls} ${selected ? 'border-emerald-500/45 bg-emerald-500/[0.06]' : 'border-black/[0.08] hover:border-black/15 rdark:border-white/10 rdark:hover:border-white/20'}`}
            >
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  {p === 'max' && <Crown size={15} weight="Bold" className="text-emerald-500" />}
                  <span className="text-[15px] font-medium">{plan_label(p)}</span>
                  {is_current && (
                    <span className="rounded-full bg-emerald-500/12 px-2 py-0.5 text-[10px] font-medium text-emerald-600 rdark:text-emerald-300">Current</span>
                  )}
                </div>
                <div className="flex flex-col items-end">
                  <span className={`text-[10.5px] line-through ${__t_faint}`}>{pr.idr_original}</span>
                  <div className="flex items-baseline gap-1.5">
                    <span className="text-[16px] font-medium">{pr.idr}</span>
                    <span className={`text-[11px] ${__t_faint}`}>/mo</span>
                    {selected && <CheckCircle size={16} weight="Bold" className="ml-0.5 self-center text-emerald-500" />}
                  </div>
                </div>
              </div>
              <p className={`mt-1 text-[12px] ${__t_sub} truncate`}>{perk}</p>
            </button>
          )
        })}
      </div>

      {/* - total - */}
      <div className="mt-6 mb-4 flex items-end justify-between">
        <span className={`text-[12.5px] ${__t_sub}`}>{plan_label(plan)} · 1 month</span>
        <div className="flex flex-col items-end">
          <span className={`text-[12px] line-through ${__t_faint}`}>{price.idr_original}</span>
          <div className="flex items-baseline gap-1.5">
            <span className="text-[24px] font-medium tracking-[-1px]">{price.idr}</span>
            <span className={`text-[12px] ${__t_faint}`}>IDR</span>
          </div>
        </div>
      </div>

      <p className={`mb-4 text-[11.5px] leading-relaxed ${__t_faint}`}>
        PayPal currently processes this plan as US${price.usd.toFixed(2)}. PayPal or your bank may apply conversion.
      </p>

      {__selected_is_upgrade && __has_time && __remaining_days > 0 && (
        <p className={`mb-3 text-[12px] leading-relaxed ${__t_sub}`}>
          Your remaining {__remaining_days} day{__remaining_days === 1 ? '' : 's'} on {plan_label(__current_plan)} carry
          over as ~{__converted_days} day{__converted_days === 1 ? '' : 's'} of {plan_label(plan)}, added on top of your
          new month.
        </p>
      )}

      {__locked ? (
        <div className={`rounded-3xl p-4 ${__inset}`}>
          <p className="text-[13px] font-medium">Your plan is active until {__fmt_day(__exp)}</p>
          <p className={`mt-1 text-[12px] leading-relaxed ${__t_sub}`}>
            Extending opens within {__EXTEND_WINDOW_DAYS} days of expiry — come back on {__fmt_day(__opens_at)}.
            You can upgrade to a higher tier at any time.
          </p>
        </div>
      ) : (
        <AuthPill
          label     ={__selected_is_upgrade && __has_time ? 'Upgrade with PayPal' : __current_plan === plan ? 'Extend with PayPal' : 'Continue to PayPal'}
          loading   ={status === 'loading'}
          onClick   ={__buy}
          withArrow
        />
      )}

      {status === 'error' && <p className="mt-2 text-center text-[11.5px] text-red-500/80">{error}</p>}

      <div className="mt-4">
        <AuthSoftLink onClick={() => router.push('/settings/billing')} subtle>Back to billing</AuthSoftLink>
      </div>

    </AuthShell>
  )

}
