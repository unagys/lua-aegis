import type { store_gateway_id, store_gateway_mode } from '@/models/db'

// - payment-gateway abstraction. every gateway (owner's OWN creds, Model B1) implements the same two    - \\
// - operations: build a hosted checkout, and verify+interpret its webhook. amounts are carried in MINOR  - \\
// - units (amount_cents); zero-decimal currencies (IDR/JPY/…) store the whole amount there.              - \\

export interface checkout_input {
  order_ref   : string
  amount_cents: number
  currency    : string
  label       : string
  return_url  : string
  cancel_url  : string
  webhook_url : string
  buyer_email ?: string | null
  buyer_ip   ?: string | null
}

export interface checkout_result {
  redirect_url: string
  external_ref: string
}

// - 'failed' = the gateway told us the charge won't happen (declined / expired / cancelled). we mark   - \\
// - the order failed so the owner's Sales log shows a clear terminal state instead of a stuck 'pending'. - \\
export type webhook_status = 'paid' | 'refunded' | 'failed' | 'other'

export interface webhook_result {
  order_ref    : string
  external_ref : string | null
  status       : webhook_status
  amount_cents?: number | null
  currency    ?: string | null
  ack         ?: unknown          // - handshake echo body (e.g. Tebex validation.webhook -> { id }) - \\
}

export interface gateway_field {
  key    : string
  label  : string
  secret : boolean          // - masked in the UI + never returned to the client - \\
  hint  ?: string
}

export type gateway_creds = Record<string, string>

export interface register_result {
  ok          : boolean
  creds_patch?: Record<string, string>   // - values we learned during registration (whsec / webhook_id) - \\
  error      ?: string
}

export interface payment_gateway {
  id             : store_gateway_id
  label          : string
  required_fields: gateway_field[]
  currencies    ?: string[]         // - uppercase allowlist; undefined = accepts any currency - \\
  create_checkout(creds: gateway_creds, mode: store_gateway_mode, input: checkout_input): Promise<checkout_result>
  verify_webhook(creds: gateway_creds, mode: store_gateway_mode, raw: string, headers: Headers): Promise<{ ok: boolean; result?: webhook_result }>
  validate_creds?(creds: gateway_creds, mode: store_gateway_mode): Promise<boolean>
  register_webhook?(creds: gateway_creds, mode: store_gateway_mode, url: string): Promise<register_result>
  // - Stripe / Xendit / Midtrans encode the environment in the key itself, so the owner's stored mode  - \\
  // - flag can disagree with reality. implement this where the key is self-describing; null means the  - \\
  // - creds say nothing and the stored mode is the only answer.                                        - \\
  detect_mode?(creds: gateway_creds): store_gateway_mode | null
}

// - currencies with no minor unit — amount_cents already holds the whole amount. - \\
const __zero_decimal = new Set(['IDR', 'JPY', 'KRW', 'VND', 'CLP', 'XAF', 'XOF', 'PYG', 'RWF', 'UGX', 'VUV', 'HUF'])

/**
 * @description convert amount_cents (minor units) to the currency's MAJOR unit for gateways that expect
 *   whole-amount values (PayPal value, Xendit amount, Midtrans gross_amount).
 * @param {number} amount_cents
 * @param {string} currency
 * @returns {number}
 */
export function major_amount(amount_cents: number, currency: string): number {

  return __zero_decimal.has(currency.toUpperCase()) ? amount_cents : amount_cents / 100

}

/**
 * @description format a major-unit value as a fixed-decimal string (PayPal amount.value).
 * @param {number} amount_cents
 * @param {string} currency
 * @returns {string}
 */
export function major_amount_string(amount_cents: number, currency: string): string {

  return __zero_decimal.has(currency.toUpperCase()) ? String(amount_cents) : (amount_cents / 100).toFixed(2)

}

/**
 * @description convert a gateway-reported MAJOR-unit amount back to minor units (webhook amount check).
 * @param {number | string} major
 * @param {string} currency
 * @returns {number | null}
 */
export function minor_amount(major: number | string | null | undefined, currency: string): number | null {

  const n = Number(major)
  if (major == null || Number.isNaN(n)) return null
  return __zero_decimal.has(currency.toUpperCase()) ? Math.round(n) : Math.round(n * 100)

}
