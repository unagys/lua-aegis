import { paypal_fetch }                  from '@/lib/paypal/client'
import { amount_string }                 from '@/lib/pricing'
import { payment_by_order_id,
         payment_complete_by_order,
         payment_mark_status }           from '@core/database/dal/payments'
import { grant_payment }                 from '@/controller/v3/billing/_grant'
import type { account_plan }             from '@/models'
import * as referral_identity            from '@core/security/referral_identity'

// - shared one-time capture+grant. used by BOTH the capture endpoint (fast UX path) and the webhook's - \\
// - CHECKOUT.ORDER.APPROVED handler (server-side backstop). captures the approved order, verifies the  - \\
// - amount against the server-recorded price, then completes + grants exactly once via the race-safe   - \\
// - DB transition — so whichever path runs first wins and the other is a no-op.                        - \\

export type capture_outcome =
  | { status: 'granted';        plan: account_plan; expiry_date_unix: number }
  | { status: 'already';        plan: string }
  | { status: 'not_found' }
  | { status: 'capture_failed' }
  | { status: 'amount_mismatch' }
  | { status: 'account_gone' }

/**
 * @description capture an APPROVED PayPal order and grant the plan. idempotent + amount-checked.
 * @param {string} order_id - PayPal order id
 * @returns {Promise<capture_outcome>}
 */
export async function capture_and_grant(order_id: string): Promise<capture_outcome> {

  const payment = await payment_by_order_id(order_id)
  if (!payment)                        return { status: 'not_found' }
  if (payment.status === 'completed')  return { status: 'already', plan: payment.plan }
  if (payment.status !== 'created')    return { status: 'capture_failed' }

  // - PayPal-Request-Id makes the capture idempotent: when the endpoint and the webhook backstop     - \\
  // - race, the loser replays the SAME capture instead of getting ORDER_ALREADY_CAPTURED.            - \\
  let cap: { status: number; ok: boolean; json: any }
  try {
    cap = await paypal_fetch(`/v2/checkout/orders/${encodeURIComponent(order_id)}/capture`, {
      method : 'POST',
      headers: { 'PayPal-Request-Id': `cap_${order_id}` },
    })
  } catch {
    return { status: 'capture_failed' }
  }

  // - belt and braces: if PayPal still reports the order as already captured (e.g. a capture from    - \\
  // - before this header shipped), read the order back and reuse its completed capture.              - \\
  if (!cap.ok && cap.json?.details?.some?.((d: { issue?: string }) => d.issue === 'ORDER_ALREADY_CAPTURED')) {
    try {
      cap = await paypal_fetch(`/v2/checkout/orders/${encodeURIComponent(order_id)}`)
    } catch {
      return { status: 'capture_failed' }
    }
  }

  const capture = cap.json?.purchase_units?.[0]?.payments?.captures?.[0] as
    { id?: string; status?: string; amount?: { value?: string; currency_code?: string } } | undefined

  if (!cap.ok || cap.json?.status !== 'COMPLETED' || !capture?.id || capture.status !== 'COMPLETED') {
    return { status: 'capture_failed' }
  }

  const __expected = amount_string(payment.amount_cents / 100)
  if (capture.amount?.value !== __expected || capture.amount?.currency_code !== payment.currency) {
    await payment_mark_status(payment.id, 'failed').catch(() => {})
    return { status: 'amount_mismatch' }
  }

  // - race-safe: only the first caller (endpoint OR webhook) transitions the row and grants. - \\
  const __payer_identity = referral_identity.paypal_payer_identity(cap.json)
  const __payer_email    = referral_identity.paypal_payer_email(cap.json)
  const __payer_hash     = __payer_identity
    ? await referral_identity.referral_identity_hash(__payer_identity)
    : null
  const __payer_email_hash = __payer_email
    ? await referral_identity.referral_identity_hash(__payer_email)
    : null
  const completed = await payment_complete_by_order(order_id, capture.id, __payer_hash, __payer_email_hash)
  if (!completed) return { status: 'already', plan: payment.plan }

  const granted = await grant_payment(completed)
  if (!granted) return { status: 'account_gone' }

  return { status: 'granted', plan: granted.plan, expiry_date_unix: granted.expiry_date_unix }

}
