import { timingSafeEqual }         from 'crypto'
import type { payment_gateway,
              checkout_input,
              checkout_result,
              gateway_creds }       from '@/lib/gateways/_types'
import { major_amount,
         minor_amount }            from '@/lib/gateways/_types'

// - Xendit (Invoices): owner's secret API key creates the invoice; the webhook is authenticated by the    - \\
// - owner's callback verification token in the x-callback-token header. amount is in the currency's major - \\
// - unit. one API host for both sandbox + live — the key itself is test vs live.                          - \\

const __base = 'https://api.xendit.co'

export const xendit_gateway: payment_gateway = {

  id             : 'xendit',
  label          : 'Xendit',
  required_fields: [
    { key: 'secret_key',     label: 'Secret API key',           secret: true, hint: 'xnd_production_… / xnd_development_…' },
    { key: 'callback_token', label: 'Webhook verification token', secret: true, hint: 'from Settings → Webhooks' },
  ],
  currencies     : ['IDR', 'PHP', 'USD', 'SGD', 'MYR', 'THB', 'VND'],

  // - one API host for both environments — only the key prefix says which one the owner connected. - \\
  detect_mode(creds: gateway_creds) {

    const key = creds.secret_key ?? ''
    if (key.startsWith('xnd_development_')) return 'sandbox'
    if (key.startsWith('xnd_production_'))  return 'live'
    return null

  },

  async validate_creds(creds: gateway_creds): Promise<boolean> {

    try {
      const auth = Buffer.from(`${creds.secret_key}:`).toString('base64')
      const res  = await fetch(`${__base}/v2/invoices?limit=1`, { headers: { Authorization: `Basic ${auth}` } })
      return res.ok
    } catch { return false }

  },

  // - auto-point the account's invoice callback at us (verification token stays owner-provided). - \\
  async register_webhook(creds: gateway_creds, _mode, url: string) {

    try {
      const auth = Buffer.from(`${creds.secret_key}:`).toString('base64')
      const res  = await fetch(`${__base}/callback_urls/invoice`, {
        method : 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Basic ${auth}` },
        body   : JSON.stringify({ url }),
      })
      if (!res.ok) {
        const json = await res.json().catch(() => ({})) as { message?: string }
        return { ok: false, error: json.message ?? `xendit callback register failed: ${res.status}` }
      }
      return { ok: true }
    } catch (e) {
      return { ok: false, error: (e as Error).message }
    }

  },

  async create_checkout(creds: gateway_creds, _mode, input: checkout_input): Promise<checkout_result> {

    const auth = Buffer.from(`${creds.secret_key}:`).toString('base64')
    const res  = await fetch(`${__base}/v2/invoices`, {
      method : 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Basic ${auth}` },
      body   : JSON.stringify({
        external_id         : input.order_ref,
        amount              : major_amount(input.amount_cents, input.currency),
        currency            : input.currency.toUpperCase(),
        success_redirect_url: input.return_url,
        failure_redirect_url: input.cancel_url,
        ...(input.buyer_email ? { payer_email: input.buyer_email } : {}),
      }),
    })
    const json = await res.json().catch(() => ({}))
    if (!res.ok || !json.invoice_url) throw new Error(`xendit create failed: ${res.status}`)
    return { redirect_url: json.invoice_url as string, external_ref: (json.id as string) ?? input.order_ref }

  },

  async verify_webhook(creds: gateway_creds, _mode, raw: string, headers: Headers) {

    const token    = headers.get('x-callback-token') ?? ''
    const expected = creds.callback_token ?? ''
    const ta       = Buffer.from(token, 'utf8')
    const tb       = Buffer.from(expected, 'utf8')
    if (!token || !expected || ta.length !== tb.length || !timingSafeEqual(ta, tb)) return { ok: false }

    let body: Record<string, unknown>
    try { body = JSON.parse(raw) } catch { return { ok: false } }

    const status   = String(body.status ?? '').toUpperCase()
    const paid     = status === 'PAID' || status === 'SETTLED'
    const refunded = status === 'REFUNDED'
    const failed   = status === 'EXPIRED' || status === 'FAILED'
    const currency = String(body.currency ?? '') || null

    return {
      ok    : true,
      result: {
        order_ref   : String(body.external_id ?? ''),
        external_ref: String(body.id ?? '') || null,
        status      : paid ? 'paid' as const : refunded ? 'refunded' as const : failed ? 'failed' as const : 'other' as const,
        amount_cents: currency ? minor_amount((body.paid_amount ?? body.amount) as number | string | undefined, currency) : null,
        currency,
      },
    }

  },

}
