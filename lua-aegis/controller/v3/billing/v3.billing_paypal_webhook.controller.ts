import { NextRequest, NextResponse }  from 'next/server'
import * as rate_limit                from '@core/security/rateLimit'
import * as middleware                from '@core/security/requestGuard'
import * as models                    from '@/models'
import { __rl_api_public }            from '@/lib/constants'
import { paypal_fetch }               from '@/lib/paypal/client'
import { subscription_cycle_days,
         amount_string }              from '@/lib/pricing'
import { payment_by_order_id,
         payment_by_provider_txn_id,
         payment_complete_by_order,
         payment_latest_by_subscription,
         payment_insert_cycle,
         payment_finalize_refund,
         payment_mark_status }        from '@core/database/dal/payments'
import { referral_process_payment,
         referral_reverse_payment }   from '@core/database/dal/referrals'
import { grant_payment }              from '@/controller/v3/billing/_grant'
import { capture_and_grant }          from '@/controller/v3/billing/_capture'
import * as referral_identity         from '@core/security/referral_identity'

async function __payer_hashes(payload: unknown, order_id?: string): Promise<{ identity_hash: string | null; email_hash: string | null }> {

  let identity = referral_identity.paypal_payer_identity(payload)
  let email    = referral_identity.paypal_payer_email(payload)
  if ((!identity || !email) && order_id) {
    const order = await paypal_fetch(`/v2/checkout/orders/${encodeURIComponent(order_id)}`).catch(() => null)
    if (order?.ok) {
      identity ||= referral_identity.paypal_payer_identity(order.json)
      email    ||= referral_identity.paypal_payer_email(order.json)
    }
  }
  const [identity_hash, email_hash] = await Promise.all([
    identity ? referral_identity.referral_identity_hash(identity) : null,
    email ? referral_identity.referral_identity_hash(email) : null,
  ])
  return { identity_hash, email_hash }

}

// - POST /api/v3/billing/paypal/webhook — PayPal's server-to-server notification. this is the         - \\
// - AUTHORITATIVE confirmation of money: it verifies the PayPal transmission signature, then drives    - \\
// - the same race-safe complete + grant path the capture endpoint uses. public (no cookie / CSRF) —   - \\
// - the signature IS the auth.                                                                          - \\

/**
 * @description verify the PayPal webhook transmission signature via PayPal's verify API. returns true
 *   only on an explicit SUCCESS verdict. in non-production with no PAYPAL_WEBHOOK_ID set, verification
 *   is skipped (dev convenience) and a warning is logged; production ALWAYS requires it.
 * @param {NextRequest} req
 * @param {unknown} event - the parsed webhook event body
 * @returns {Promise<boolean>}
 */
async function __verify_signature(req: NextRequest, event: unknown): Promise<boolean> {

  const webhook_id = process.env.PAYPAL_WEBHOOK_ID ?? ''

  if (!webhook_id) {
    if (process.env.NODE_ENV === 'production') return false
    console.log('[ - PAYPAL WEBHOOK - ] PAYPAL_WEBHOOK_ID unset — skipping signature verification (dev only)')
    return true
  }

  const body = {
    auth_algo        : req.headers.get('paypal-auth-algo'),
    cert_url         : req.headers.get('paypal-cert-url'),
    transmission_id  : req.headers.get('paypal-transmission-id'),
    transmission_sig : req.headers.get('paypal-transmission-sig'),
    transmission_time: req.headers.get('paypal-transmission-time'),
    webhook_id,
    webhook_event    : event,
  }

  if (!body.auth_algo || !body.cert_url || !body.transmission_id || !body.transmission_sig || !body.transmission_time) {
    return false
  }

  try {
    const res = await paypal_fetch('/v1/notifications/verify-webhook-signature', { method: 'POST', body })
    return res.ok && res.json?.verification_status === 'SUCCESS'
  } catch (err) {
    console.log(`[ - PAYPAL WEBHOOK - ] verify error: ${(err as Error).message}`)
    return false
  }

}

/**
 * @description handle a one-time capture completion. reconciles the capture against the pending
 *   payment row by order id, transitions it race-safely, and grants plan time exactly once.
 * @param {any} resource - the PAYMENT.CAPTURE.COMPLETED resource
 * @returns {Promise<void>}
 */
async function __handle_capture_completed(resource: any): Promise<void> {

  const order_id   = resource?.supplementary_data?.related_ids?.order_id as string | undefined
  const capture_id = resource?.id as string | undefined
  if (!order_id || !capture_id) return

  const payment = await payment_by_order_id(order_id)
  if (!payment) return
  if (payment.status === 'completed') {
    await referral_process_payment(payment.account_id, payment.id)
    return
  }
  if (payment.status !== 'created') return

  // - defense in depth: the captured amount must match the server-recorded price before any grant. - \\
  const __amount   = resource?.amount as { value?: string; currency_code?: string } | undefined
  const __expected = amount_string(payment.amount_cents / 100)
  if (__amount && (__amount.value !== __expected || __amount.currency_code !== payment.currency)) {
    console.log(`[ - PAYPAL WEBHOOK - ] capture amount mismatch on ${order_id}: got ${__amount.value} ${__amount.currency_code}`)
    await payment_mark_status(payment.id, 'failed').catch(() => {})
    return
  }

  const payer_hashes = await __payer_hashes(resource, order_id)
  const completed = await payment_complete_by_order(order_id, capture_id, payer_hashes.identity_hash, payer_hashes.email_hash)
  if (completed) {
    await grant_payment(completed)
    await referral_process_payment(completed.account_id, completed.id)
  }

}

/**
 * @description handle a refund of a completed payment (capture refund or subscription-cycle sale
 *   refund). flips the payment row to refunded race-safely, then claws back exactly the days that
 *   payment granted — so "pay, get 30 days, refund via PayPal, keep the plan" is not a thing.
 * @param {string} txn_id - the refunded capture id / sale id
 * @returns {Promise<void>}
 */
async function __handle_refund(txn_id: string): Promise<void> {

  const recorded = await payment_by_provider_txn_id(txn_id)
  if (!recorded || !['completed', 'refunded'].includes(recorded.status)) return

  await referral_reverse_payment(recorded.id, 'paypal_refund')
  const refund = await payment_finalize_refund(recorded.id)
  if (!refund.ok) throw new Error(`refund finalization rejected: ${refund.reason ?? 'unknown'}`)
  if (!refund.already) {
    console.log(`[ - PAYPAL WEBHOOK - ] refund ${txn_id}: atomically revoked ${refund.duration_days ?? 0}d and restored ${refund.credit_restored_cents ?? 0}¢ credit`)
  }

}

/**
 * @description handle CHECKOUT.ORDER.APPROVED — the server-side backstop for one-time orders. captures
 *   the approved order and grants the plan WITHOUT depending on the buyer's browser returning to the
 *   billing page (which is why a stuck/closed PayPal tab previously left the order uncaptured).
 *   idempotent with the capture endpoint via the shared helper.
 * @param {any} resource - the CHECKOUT.ORDER.APPROVED resource (an order)
 * @returns {Promise<void>}
 */
async function __handle_order_approved(resource: any): Promise<void> {

  const order_id = resource?.id as string | undefined
  if (!order_id) return
  await capture_and_grant(order_id)
  const payment = await payment_by_order_id(order_id)
  if (payment?.status === 'completed') await referral_process_payment(payment.account_id, payment.id)

}

/**
 * @description handle a subscription cycle payment (PAYMENT.SALE.COMPLETED with a billing agreement).
 *   maps the subscription id back to its account/plan, records the cycle keyed on the sale id (unique →
 *   idempotent), and grants one billing cycle of plan time.
 * @param {any} resource - the PAYMENT.SALE.COMPLETED resource
 * @returns {Promise<void>}
 */
async function __handle_subscription_sale(resource: any): Promise<void> {

  const subscription_id = resource?.billing_agreement_id as string | undefined
  const sale_id         = resource?.id as string | undefined
  if (!subscription_id || !sale_id) return

  const base = await payment_latest_by_subscription(subscription_id)
  if (!base) return

  // - the sale amount must match the plan's recorded cycle price — a discounted / partial sale must  - \\
  // - never grant a full cycle of plan time.                                                          - \\
  const __total    = resource?.amount?.total as string | undefined
  const __currency = resource?.amount?.currency as string | undefined
  const __expected_cents = base.status === 'created'
    ? base.amount_cents
    : base.recurring_amount_cents ?? base.amount_cents
  const __expected = amount_string(__expected_cents / 100)
  if (__total !== __expected || (__currency && __currency !== base.currency)) {
    console.log(`[ - PAYPAL WEBHOOK - ] sub sale amount mismatch on ${subscription_id}: got ${__total} ${__currency}, want ${__expected}`)
    return
  }

  const amount_cents = __expected_cents
  const payer_hashes = await __payer_hashes(resource)
  const cycle = await payment_insert_cycle({
    account_id     : base.account_id,
    subscription_id,
    provider_txn_id: sale_id,
    plan           : base.plan,
    duration_days  : subscription_cycle_days(),
    amount_cents,
    recurring_amount_cents: base.recurring_amount_cents ?? base.amount_cents,
    currency       : base.currency,
    payer_identity_hash: payer_hashes.identity_hash,
    payer_email_hash   : payer_hashes.email_hash,
    checkout_ip_prefix_hash: base.checkout_ip_prefix_hash,
  })

  if (cycle) {
    await grant_payment(cycle)
    await referral_process_payment(cycle.account_id, cycle.id)
    return
  }

  const recorded = await payment_by_provider_txn_id(sale_id)
  if (recorded?.status === 'completed') await referral_process_payment(recorded.account_id, recorded.id)

}

/**
 * @description PayPal webhook entrypoint. verifies the signature then dispatches on event_type.
 *   always returns 200 for verified-but-unhandled events so PayPal stops retrying; 400 on a failed
 *   signature.
 * @param {NextRequest} req
 * @returns {NextResponse}
 */
export async function handle_billing_paypal_webhook(req: NextRequest): Promise<NextResponse> {

  // - generous rate limit: real PayPal traffic is a trickle; this only stops floods of bogus events   - \\
  // - from burning a signature-verify API call per request.                                            - \\
  const ip = middleware.get_client_ip(req)
  const rl = rate_limit.check_rate_limit(`paypal_webhook:${ip}`, __rl_api_public.window_ms, __rl_api_public.max)
  if (!rl.allowed) {
    return NextResponse.json(models.err_response('Rate limit exceeded', 'RATE_LIMIT'), { status: 429 })
  }

  let event: any
  try {
    const raw = await req.text()
    event     = raw ? JSON.parse(raw) : {}
  } catch {
    return NextResponse.json(models.err_response('Invalid payload', 'BAD_REQUEST'), { status: 400 })
  }

  const ok = await __verify_signature(req, event)
  if (!ok) {
    console.log('[ - PAYPAL WEBHOOK - ] signature verification failed')
    return NextResponse.json(models.err_response('Invalid signature', 'INVALID_SIGNATURE'), { status: 400 })
  }

  const event_type = event?.event_type as string | undefined
  const resource   = event?.resource

  try {
    switch (event_type) {
      case 'CHECKOUT.ORDER.APPROVED':
        // - server-side capture backstop: complete the order even if the browser never returned. - \\
        await __handle_order_approved(resource)
        break
      case 'PAYMENT.CAPTURE.COMPLETED':
        await __handle_capture_completed(resource)
        break
      case 'PAYMENT.SALE.COMPLETED':
        // - only subscription sales carry a billing_agreement_id; one-time sales are ignored here     - \\
        // - (handled via the capture event above).                                                     - \\
        if (resource?.billing_agreement_id) await __handle_subscription_sale(resource)
        break
      case 'PAYMENT.CAPTURE.REFUNDED': {
        // - resource is a refund object; the refunded capture id is the tail of its 'up' link. - \\
        const __up  = (resource?.links as { rel: string; href: string }[] | undefined)?.find(l => l.rel === 'up')?.href ?? ''
        const __cap = __up.split('/').pop() ?? ''
        if (__cap) await __handle_refund(__cap)
        break
      }
      case 'PAYMENT.SALE.REFUNDED': {
        const __sale = resource?.sale_id as string | undefined
        if (__sale) await __handle_refund(__sale)
        break
      }
      default:
        // - ack every other verified event (approved / activated / cancelled / etc). no plan change. - \\
        break
    }
  } catch (err) {
    console.log(`[ - PAYPAL WEBHOOK - ] handler error (${event_type}): ${(err as Error).message}`)
    return NextResponse.json(models.err_response('Webhook processing failed', 'INTERNAL'), { status: 500 })
  }

  return NextResponse.json(models.msg_response('ok'))

}
