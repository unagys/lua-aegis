import { createHash, createHmac, timingSafeEqual } from 'crypto'
import type { payment_gateway,
              checkout_input,
              checkout_result,
              gateway_creds }       from '@/lib/gateways/_types'
import { major_amount, minor_amount } from '@/lib/gateways/_types'

// - Tebex (Checkout API): owner's OWN project creds (project id + private key, Basic auth) build a hosted  - \\
// - basket; the webhook is authenticated by X-Signature = HMAC-SHA256(sha256(rawBody), webhook_secret).    - \\
// - Tebex is merchant-of-record: the charge lands in the owner's Tebex account in that account's store     - \\
// - currency, so amount is sent as a plain MAJOR-unit number and no static currency allowlist applies.     - \\
// - Webhook endpoints are added in the owner's Tebex panel (no register API), so webhook_secret is manual. - \\

const __base = 'https://checkout.tebex.io'

// - constant-time hex compare (webhook signature). - \\
function safe_equal_hex(a: string, b: string): boolean {

  const ba = Buffer.from(a, 'utf8')
  const bb = Buffer.from(b, 'utf8')
  return ba.length === bb.length && timingSafeEqual(ba, bb)

}

/**
 * @description a deliverable-looking fallback email for Tebex baskets when the buyer gave none. the store
 *   identifies buyers by Discord and delivers the key via the lua-aegis claim link, not the Tebex receipt.
 *   the domain is taken from the request's own urls so the module stays free of app-config coupling.
 * @param {checkout_input} input
 * @returns {string}
 */
function __fallback_email(input: checkout_input): string {

  let host = 'tebex.store'
  for (const u of [input.return_url, input.webhook_url]) {
    try { const h = new URL(u).host; if (h) { host = h; break } } catch { /* try next url */ }
  }
  return `no-reply+${input.order_ref}@${host}`

}

/**
 * @description pull our order_ref back out of a Tebex webhook subject (echoed from basket.custom).
 * @param {Record<string, unknown>} subject
 * @returns {string}
 */
function __order_ref_of(subject: Record<string, unknown>): string {

  // - custom is typed `object` in the API but is echoed verbatim; accept a bare string or { order_ref }. - \\
  const read = (c: unknown): string => {
    if (typeof c === 'string') return c
    if (c && typeof c === 'object') { const r = (c as Record<string, unknown>).order_ref; if (typeof r === 'string') return r }
    return ''
  }
  const direct = read(subject.custom)
  if (direct) return direct
  const basket   = subject.basket as Record<string, unknown> | undefined
  const inbasket = read(basket?.custom)
  if (inbasket) return inbasket
  const products = subject.products as Array<Record<string, unknown>> | undefined
  for (const p of products ?? []) { const v = read(p.custom); if (v) return v }
  return ''

}

export const tebex_gateway: payment_gateway = {

  id             : 'tebex',
  label          : 'Tebex',
  required_fields: [
    { key: 'project_id',     label: 'Project ID',     secret: true, hint: 'Checkout project id (Basic auth username)' },
    { key: 'private_key',    label: 'Private key',    secret: true, hint: 'Checkout project private key' },
    { key: 'webhook_secret', label: 'Webhook secret', secret: true, hint: 'from Tebex panel -> Webhooks (after you add the endpoint URL)' },
  ],
  // - currencies: undefined -> the charge uses the owner's Tebex store currency; product currency must match. - \\

  async create_checkout(creds: gateway_creds, _mode, input: checkout_input): Promise<checkout_result> {

    const auth  = Buffer.from(`${creds.project_id}:${creds.private_key}`).toString('base64')
    const email = input.buyer_email && input.buyer_email.trim() ? input.buyer_email.trim() : __fallback_email(input)
    const res   = await fetch(`${__base}/api/checkout`, {
      method : 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json', Authorization: `Basic ${auth}` },
      body   : JSON.stringify({
        basket: {
          first_name            : 'Store',
          last_name             : 'Customer',
          email,
          custom                : { order_ref: input.order_ref },
          return_url            : input.cancel_url,
          complete_url          : input.return_url,
          complete_auto_redirect: true,
        },
        items: [
          // - CheckoutItem.package carries the single/subscription enum; keep item-level `type` for wire compatibility. - \\
          { type: 'single', package: { name: input.label, type: 'single', qty: 1, price: major_amount(input.amount_cents, input.currency) } },
        ],
      }),
    })
    const json     = await res.json().catch(() => ({})) as Record<string, unknown>
    // - success returns a `Basket` (ident + links.checkout) at the top level; guard a data-wrapped shape too. - \\
    const basket   = (json.data as Record<string, unknown> | undefined) ?? json
    const checkout = (basket.links as { checkout?: string } | undefined)?.checkout
    if (!res.ok || !checkout) {
      const detail = String((json.detail ?? json.title ?? '') || '')
      throw new Error(`tebex create failed: ${res.status}${detail ? ` ${detail}` : ''}`)
    }
    return { redirect_url: checkout, external_ref: (basket.ident as string) ?? input.order_ref }

  },

  async verify_webhook(creds: gateway_creds, _mode, raw: string, headers: Headers) {

    const signature = headers.get('x-signature') ?? ''
    const expected  = createHmac('sha256', creds.webhook_secret ?? '').update(createHash('sha256').update(raw).digest('hex')).digest('hex')
    if (!signature || !safe_equal_hex(expected, signature)) return { ok: false }

    let body: Record<string, unknown>
    try { body = JSON.parse(raw) } catch { return { ok: false } }

    const type = String(body.type ?? '')

    // - endpoint validation handshake: Tebex expects HTTP 200 echoing the event id. - \\
    if (type === 'validation.webhook') {
      return { ok: true, result: { order_ref: '', external_ref: null, status: 'other' as const, ack: { id: body.id } } }
    }

    const subject   = (body.subject as Record<string, unknown> | undefined) ?? {}
    const price     = subject.price as Record<string, unknown> | undefined
    const currency  = String(price?.currency ?? subject.currency ?? '') || null
    const paid      = type === 'payment.completed'
    // - dispute.lost = chargeback finalised against the seller: money clawed back, so revoke like a refund. - \\
    const refunded  = type === 'payment.refunded' || type === 'payment.dispute.lost'
    const failed    = type === 'payment.declined' || type === 'payment.dispute.opened'

    return {
      ok    : true,
      result: {
        order_ref   : __order_ref_of(subject),
        external_ref: String(subject.transaction_id ?? subject.id ?? '') || null,
        status      : paid ? 'paid' as const : refunded ? 'refunded' as const : failed ? 'failed' as const : 'other' as const,
        amount_cents: currency ? minor_amount((price?.amount ?? subject.amount) as number | string | undefined, currency) : null,
        currency,
      },
    }

  },

}
