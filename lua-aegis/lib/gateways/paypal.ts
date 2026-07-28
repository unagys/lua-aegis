import type { payment_gateway,
              checkout_input,
              checkout_result,
              gateway_creds }       from '@/lib/gateways/_types'
import { major_amount_string }      from '@/lib/gateways/_types'
import type { store_gateway_mode }  from '@/models/db'

// - PayPal Business: owner's own client_id/secret create + capture the order; the webhook is verified via - \\
// - PayPal's verify-webhook-signature API with the owner's webhook_id. order_ref rides in custom_id. we    - \\
// - capture inside the webhook on CHECKOUT.ORDER.APPROVED (server-side backstop) then report paid.         - \\

function base(mode: store_gateway_mode): string {

  return mode === 'live' ? 'https://api-m.paypal.com' : 'https://api-m.sandbox.paypal.com'

}

async function access_token(creds: gateway_creds, mode: store_gateway_mode): Promise<string> {

  const auth = Buffer.from(`${creds.client_id}:${creds.secret}`).toString('base64')
  const res  = await fetch(`${base(mode)}/v1/oauth2/token`, {
    method : 'POST',
    headers: { Authorization: `Basic ${auth}`, 'Content-Type': 'application/x-www-form-urlencoded' },
    body   : 'grant_type=client_credentials',
  })
  const json = await res.json().catch(() => ({}))
  if (!res.ok || !json.access_token) throw new Error(`paypal token failed: ${res.status}`)
  return json.access_token as string

}

interface paypal_link { rel: string; href: string }

export const paypal_gateway: payment_gateway = {

  id             : 'paypal',
  label          : 'PayPal',
  required_fields: [
    { key: 'client_id', label: 'Client ID', secret: false },
    { key: 'secret',    label: 'Secret',    secret: true },
  ],
  currencies     : ['AUD', 'BRL', 'CAD', 'CHF', 'CZK', 'DKK', 'EUR', 'GBP', 'HKD', 'HUF', 'ILS', 'JPY', 'MXN', 'MYR', 'NOK', 'NZD', 'PHP', 'PLN', 'SEK', 'SGD', 'THB', 'TWD', 'USD'],

  async validate_creds(creds: gateway_creds, mode: store_gateway_mode): Promise<boolean> {

    try { await access_token(creds, mode); return true }
    catch { return false }

  },

  // - fully automated webhook: reuse the app's webhook for our url, else create one; keep its id. - \\
  async register_webhook(creds: gateway_creds, mode: store_gateway_mode, url: string) {

    try {
      const token = await access_token(creds, mode)
      const list  = await fetch(`${base(mode)}/v1/notifications/webhooks`, {
        headers: { Authorization: `Bearer ${token}` },
      }).then(r => r.json()).catch(() => null) as { webhooks?: { id: string; url: string }[] } | null

      const existing = list?.webhooks?.find(w => w.url === url)
      if (existing) return { ok: true, creds_patch: { webhook_id: existing.id } }

      const res  = await fetch(`${base(mode)}/v1/notifications/webhooks`, {
        method : 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body   : JSON.stringify({
          url,
          event_types: [
            { name: 'CHECKOUT.ORDER.APPROVED' },
            { name: 'PAYMENT.CAPTURE.COMPLETED' },
            { name: 'PAYMENT.CAPTURE.REFUNDED' },
          ],
        }),
      })
      const json = await res.json().catch(() => ({})) as { id?: string; message?: string }
      if (!res.ok || !json.id) return { ok: false, error: json.message ?? `paypal webhook create failed: ${res.status}` }
      return { ok: true, creds_patch: { webhook_id: json.id } }
    } catch (e) {
      return { ok: false, error: (e as Error).message }
    }

  },

  async create_checkout(creds: gateway_creds, mode, input: checkout_input): Promise<checkout_result> {

    const token = await access_token(creds, mode)
    const res   = await fetch(`${base(mode)}/v2/checkout/orders`, {
      method : 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body   : JSON.stringify({
        intent        : 'CAPTURE',
        purchase_units: [{
          custom_id: input.order_ref,
          amount   : { currency_code: input.currency.toUpperCase(), value: major_amount_string(input.amount_cents, input.currency) },
        }],
        application_context: {
          return_url         : input.return_url,
          cancel_url         : input.cancel_url,
          user_action        : 'PAY_NOW',
          shipping_preference: 'NO_SHIPPING',
        },
      }),
    })
    const json    = await res.json().catch(() => ({}))
    const approve = (json.links as paypal_link[] | undefined)?.find(l => l.rel === 'approve')?.href
    if (!res.ok || !approve) throw new Error(`paypal create failed: ${res.status}`)
    return { redirect_url: approve, external_ref: json.id as string }

  },

  async verify_webhook(creds: gateway_creds, mode, raw: string, headers: Headers) {

    let event: Record<string, unknown>
    try { event = JSON.parse(raw) } catch { return { ok: false } }

    // - verify the transmission signature against the owner's webhook_id. - \\
    let token: string
    try { token = await access_token(creds, mode) } catch { return { ok: false } }

    const verify = await fetch(`${base(mode)}/v1/notifications/verify-webhook-signature`, {
      method : 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body   : JSON.stringify({
        auth_algo        : headers.get('paypal-auth-algo'),
        cert_url         : headers.get('paypal-cert-url'),
        transmission_id  : headers.get('paypal-transmission-id'),
        transmission_sig : headers.get('paypal-transmission-sig'),
        transmission_time: headers.get('paypal-transmission-time'),
        webhook_id       : creds.webhook_id,
        webhook_event    : event,
      }),
    }).then(r => r.json()).catch(() => null)

    if (verify?.verification_status !== 'SUCCESS') return { ok: false }

    const type     = event.event_type as string | undefined
    const resource = event.resource as Record<string, unknown> | undefined

    if (type === 'CHECKOUT.ORDER.APPROVED' && resource) {
      const order_id  = resource.id as string
      const custom_id = ((resource.purchase_units as { custom_id?: string }[] | undefined)?.[0]?.custom_id) ?? ''
      // - server-side capture on approval. only a real capture counts as paid: a declined capture   - \\
      // - (INSTRUMENT_DECLINED etc.) must NOT mint; ORDER_ALREADY_CAPTURED means money is in.        - \\
      try {
        const cap = await fetch(`${base(mode)}/v2/checkout/orders/${order_id}/capture`, {
          method : 'POST',
          headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', 'PayPal-Request-Id': `cap_${order_id}` },
        })
        const cap_json = await cap.json().catch(() => ({})) as { status?: string; details?: { issue?: string }[] }
        const captured = cap.ok && cap_json.status === 'COMPLETED'
        const already  = !cap.ok && (cap_json.details ?? []).some(d => d.issue === 'ORDER_ALREADY_CAPTURED')
        if (!captured && !already) return { ok: true }   // - not paid (yet); PAYMENT.CAPTURE.COMPLETED handles late success - \\
      } catch { return { ok: true } }                    // - transient; wait for the capture event instead of minting blind - \\
      return { ok: true, result: { order_ref: custom_id, external_ref: order_id, status: 'paid' } }
    }

    if (type === 'PAYMENT.CAPTURE.COMPLETED' && resource) {
      return { ok: true, result: { order_ref: (resource.custom_id as string) ?? '', external_ref: resource.id as string, status: 'paid' } }
    }

    if (type === 'PAYMENT.CAPTURE.REFUNDED' && resource) {
      const custom_id = (resource.custom_id as string) ?? ''
      if (!custom_id) return { ok: true }
      return { ok: true, result: { order_ref: custom_id, external_ref: resource.id as string, status: 'refunded' } }
    }

    // - the charge won't happen: buyer's funding source was declined / the order voided. mark it failed  - \\
    // - so the owner's log shows a clear terminal state (custom_id rides on the order/capture resource). - \\
    if ((type === 'CHECKOUT.ORDER.DECLINED' || type === 'PAYMENT.CAPTURE.DENIED' || type === 'CHECKOUT.ORDER.VOIDED') && resource) {
      const custom_id = ((resource.purchase_units as { custom_id?: string }[] | undefined)?.[0]?.custom_id) ?? (resource.custom_id as string) ?? ''
      if (!custom_id) return { ok: true }
      return { ok: true, result: { order_ref: custom_id, external_ref: resource.id as string, status: 'failed' } }
    }

    return { ok: true }

  },

}
