// - payments DB row interface — one row per purchase intent / money event. backs the PayPal        - \\
// - self-serve checkout (one-time) and subscription cycles. amount is stored in integer cents to     - \\
// - avoid float/numeric-string drift. provider_txn_id is the idempotency key (capture id / sale id). - \\

export type payment_provider = 'paypal'
export type payment_type     = 'one_time' | 'subscription'
export type payment_status   = 'created' | 'completed' | 'failed' | 'refunded' | 'cancelled'

export interface payment_row {
  id             : string
  provider       : payment_provider
  type           : payment_type
  // - PayPal order id (one-time correlation) / subscription id (recurring correlation). - \\
  order_id       : string | null
  subscription_id: string | null
  // - the money-event id (capture id for one-time, sale/txn id for a subscription cycle). UNIQUE — - \\
  // - the single source of idempotency so the same payment can never grant plan time twice.         - \\
  provider_txn_id: string | null
  account_id     : string
  plan           : string          // - billable plan granted (pro | pro_plus | max) - \\
  months         : number | null   // - term length for one-time; null for a subscription cycle - \\
  duration_days  : number          // - days of plan time this payment grants - \\
  amount_cents   : number          // - charged amount in integer cents (USD), AFTER referral discount + credit - \\
  recurring_amount_cents?: number | null // - undiscounted renewal amount for subscription reconciliation - \\
  currency       : string
  // - referral adjustments applied to this order (migration 120). credit_applied_cents = store credit - \\
  // - debited at grant; discount_pct = referred-user discount used. both 0 when no referral.            - \\
  credit_applied_cents?: number
  discount_pct        ?: number
  payer_identity_hash      : string | null
  payer_email_hash         : string | null
  checkout_ip_prefix_hash  : string | null
  status         : payment_status
  created_at     : string          // - timestamptz iso - \\
  updated_at     : string
}
