import Stripe                       from 'stripe'
import type { payment_gateway,
              checkout_input,
              checkout_result,
              gateway_creds }       from '@/lib/gateways/_types'

// - Stripe: owner's own secret key builds the Checkout Session; the endpoint signing secret verifies the - \\
// - webhook. amount_cents maps straight to unit_amount (Stripe is zero-decimal aware).                    - \\

function client(creds: gateway_creds): Stripe {

  return new Stripe(creds.secret_key)

}

export const stripe_gateway: payment_gateway = {

  id             : 'stripe',
  label          : 'Stripe',
  required_fields: [
    { key: 'secret_key', label: 'Secret key', secret: true, hint: 'sk_live_… or sk_test_…' },
  ],

  // - Stripe ignores the stored mode flag entirely: the key prefix IS the environment. - \\
  detect_mode(creds: gateway_creds) {

    const key = creds.secret_key ?? ''
    if (key.startsWith('sk_test_') || key.startsWith('rk_test_')) return 'sandbox'
    if (key.startsWith('sk_live_') || key.startsWith('rk_live_')) return 'live'
    return null

  },

  async validate_creds(creds: gateway_creds): Promise<boolean> {

    try { await client(creds).balance.retrieve(); return true }
    catch { return false }

  },

  // - fully automated webhook: recreate our endpoint (the signing secret is only revealed at create). - \\
  async register_webhook(creds: gateway_creds, _mode, url: string) {

    try {
      const stripe   = client(creds)
      const existing = await stripe.webhookEndpoints.list({ limit: 100 })
      for (const ep of existing.data) {
        if (ep.url === url) await stripe.webhookEndpoints.del(ep.id).catch(() => {})
      }
      const ep = await stripe.webhookEndpoints.create({
        url,
        enabled_events: ['checkout.session.completed', 'checkout.session.async_payment_succeeded', 'charge.refunded'],
        description   : 'lua-aegis storefront (auto)',
      })
      if (!ep.secret) return { ok: false, error: 'Stripe did not return a signing secret' }
      return { ok: true, creds_patch: { webhook_secret: ep.secret } }
    } catch (e) {
      return { ok: false, error: (e as Error).message }
    }

  },

  async create_checkout(creds: gateway_creds, _mode, input: checkout_input): Promise<checkout_result> {

    const stripe  = client(creds)
    const session = await stripe.checkout.sessions.create({
      mode       : 'payment',
      line_items : [{
        price_data: {
          currency    : input.currency.toLowerCase(),
          unit_amount : input.amount_cents,
          product_data: { name: input.label },
        },
        quantity: 1,
      }],
      success_url        : input.return_url,
      cancel_url         : input.cancel_url,
      client_reference_id: input.order_ref,
      metadata           : { order_ref: input.order_ref },
      payment_intent_data: { metadata: { order_ref: input.order_ref } },
      ...(input.buyer_email ? { customer_email: input.buyer_email } : {}),
    })

    return { redirect_url: session.url ?? '', external_ref: session.id }

  },

  async verify_webhook(creds: gateway_creds, _mode, raw: string, headers: Headers) {

    const sig = headers.get('stripe-signature')
    if (!sig) return { ok: false }

    let event: Stripe.Event
    try { event = client(creds).webhooks.constructEvent(raw, sig, creds.webhook_secret) }
    catch { return { ok: false } }

    // - async_payment_succeeded covers delayed methods (bank transfers) where completed fires unpaid. - \\
    if (event.type === 'checkout.session.completed' || event.type === 'checkout.session.async_payment_succeeded') {
      const s = event.data.object as Stripe.Checkout.Session
      const order_ref = (s.metadata?.order_ref ?? s.client_reference_id ?? '') as string
      const paid      = s.payment_status === 'paid' || event.type === 'checkout.session.async_payment_succeeded'
      return { ok: true, result: { order_ref, external_ref: s.id, status: paid ? 'paid' as const : 'other' as const, amount_cents: s.amount_total, currency: s.currency } }
    }

    // - the session expired or its async payment failed → the charge won't happen. mark the order failed. - \\
    if (event.type === 'checkout.session.expired' || event.type === 'checkout.session.async_payment_failed') {
      const s = event.data.object as Stripe.Checkout.Session
      const order_ref = (s.metadata?.order_ref ?? s.client_reference_id ?? '') as string
      if (!order_ref) return { ok: true }
      return { ok: true, result: { order_ref, external_ref: s.id, status: 'failed' as const } }
    }

    if (event.type === 'charge.refunded') {
      const charge = event.data.object as Stripe.Charge
      // - the charge doesn't carry our metadata, but the PaymentIntent does; retrieve it for order_ref. - \\
      let order_ref = ''
      try {
        const pi_id = typeof charge.payment_intent === 'string' ? charge.payment_intent : charge.payment_intent?.id
        if (pi_id) {
          const pi = await client(creds).paymentIntents.retrieve(pi_id)
          order_ref = (pi.metadata?.order_ref ?? '') as string
        }
      } catch { /* - best-effort - */ }
      if (!order_ref) return { ok: true }
      return { ok: true, result: { order_ref, external_ref: charge.id, status: 'refunded' as const } }
    }

    return { ok: true }

  },

}
