import { createHash, timingSafeEqual } from 'crypto'
import type { payment_gateway,
              checkout_input,
              checkout_result,
              gateway_creds }       from '@/lib/gateways/_types'
import { major_amount }            from '@/lib/gateways/_types'
import type { store_gateway_mode } from '@/models/db'

// - Midtrans (Snap): owner's server_key builds the transaction; the webhook is verified by SHA512 over    - \\
// - order_id + status_code + gross_amount + server_key. IDR only (gross_amount is whole rupiah).           - \\

function base(mode: store_gateway_mode): string {

  return mode === 'live' ? 'https://app.midtrans.com' : 'https://app.sandbox.midtrans.com'

}

function core_base(mode: store_gateway_mode): string {

  return mode === 'live' ? 'https://api.midtrans.com' : 'https://api.sandbox.midtrans.com'

}

// - constant-time hex compare (webhook signature). - \\
function safe_equal_hex(a: string, b: string): boolean {

  const ba = Buffer.from(a, 'utf8')
  const bb = Buffer.from(b, 'utf8')
  return ba.length === bb.length && timingSafeEqual(ba, bb)

}

export const midtrans_gateway: payment_gateway = {

  id             : 'midtrans',
  label          : 'Midtrans',
  required_fields: [
    { key: 'server_key', label: 'Server key', secret: true, hint: 'Mid-server-… / SB-Mid-server-…' },
    { key: 'client_key', label: 'Client key', secret: false, hint: 'Mid-client-… (optional)' },
  ],
  currencies     : ['IDR'],

  // - sandbox server keys carry the SB- prefix; production keys start straight at Mid-server-. - \\
  detect_mode(creds: gateway_creds) {

    const key = creds.server_key ?? ''
    if (key.startsWith('SB-Mid-server-')) return 'sandbox'
    if (key.startsWith('Mid-server-'))    return 'live'
    return null

  },

  async validate_creds(creds: gateway_creds, mode: store_gateway_mode): Promise<boolean> {

    // - Core API status of a nonsense order: 404 = key accepted, 401 = bad key. - \\
    try {
      const auth = Buffer.from(`${creds.server_key}:`).toString('base64')
      const res  = await fetch(`${core_base(mode)}/v2/__aegis_probe__/status`, { headers: { Accept: 'application/json', Authorization: `Basic ${auth}` } })
      return res.status !== 401
    } catch { return false }

  },

  async create_checkout(creds: gateway_creds, mode, input: checkout_input): Promise<checkout_result> {

    const auth = Buffer.from(`${creds.server_key}:`).toString('base64')
    const res  = await fetch(`${base(mode)}/snap/v1/transactions`, {
      method : 'POST',
      // - X-Override-Notification routes THIS transaction's webhook to us — no dashboard setup needed. - \\
      headers: { 'Content-Type': 'application/json', Accept: 'application/json', Authorization: `Basic ${auth}`, 'X-Override-Notification': input.webhook_url },
      body   : JSON.stringify({
        transaction_details: { order_id: input.order_ref, gross_amount: Math.round(major_amount(input.amount_cents, input.currency)) },
        callbacks          : { finish: input.return_url },
        ...(input.buyer_email ? { customer_details: { email: input.buyer_email } } : {}),
      }),
    })
    const json = await res.json().catch(() => ({}))
    if (!res.ok || !json.redirect_url) throw new Error(`midtrans create failed: ${res.status}`)
    return { redirect_url: json.redirect_url as string, external_ref: (json.token as string) ?? input.order_ref }

  },

  async verify_webhook(creds: gateway_creds, _mode, raw: string, _headers: Headers) {

    let body: Record<string, unknown>
    try { body = JSON.parse(raw) } catch { return { ok: false } }

    const order_id      = String(body.order_id ?? '')
    const status_code   = String(body.status_code ?? '')
    const gross_amount  = String(body.gross_amount ?? '')
    const signature_key = String(body.signature_key ?? '')
    const tx_status     = String(body.transaction_status ?? '')
    const fraud_status  = String(body.fraud_status ?? '')

    const expected = createHash('sha512').update(`${order_id}${status_code}${gross_amount}${creds.server_key}`).digest('hex')
    if (!signature_key || !safe_equal_hex(expected, signature_key)) return { ok: false }

    const paid     = tx_status === 'settlement' || (tx_status === 'capture' && fraud_status !== 'challenge')
    const refunded = tx_status === 'refund' || tx_status === 'partial_refund'
    const failed   = tx_status === 'deny' || tx_status === 'cancel' || tx_status === 'expire' || tx_status === 'failure'

    return {
      ok    : true,
      result: {
        order_ref   : order_id,
        external_ref: String(body.transaction_id ?? '') || null,
        status      : paid ? 'paid' as const : refunded ? 'refunded' as const : failed ? 'failed' as const : 'other' as const,
        amount_cents: Math.round(Number(gross_amount)) || null,
        currency    : 'IDR',
      },
    }

  },

}
