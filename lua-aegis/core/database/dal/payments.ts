import { get_supabase }                       from '@core/database/supabase'
import type { payment_row, payment_type,
              payment_status }                 from '@/models/db'

// - payments DAL — purchase intents + completed money events for the PayPal checkout. all idempotency - \\
// - lives on the DB unique indexes (order_id, provider_txn_id); the guarded transitions below turn     - \\
// - those into race-safe "grant exactly once" primitives, same shape as invite_code_redeem.            - \\

/**
 * @description insert a pending payment row at order-create time. records the intended plan/term so
 *   the later money event can be reconciled against a server-known price.
 * @param {{ account_id, type, plan, months, duration_days, amount_cents, currency, order_id?, subscription_id? }} params
 * @returns {Promise<payment_row>}
 */
export async function payment_create_pending(params: {
  account_id          : string
  type                : payment_type
  plan                : string
  months              : number | null
  duration_days       : number
  amount_cents        : number
  recurring_amount_cents?: number | null
  currency            : string
  order_id           ?: string | null
  subscription_id    ?: string | null
  credit_applied_cents?: number
  discount_pct        ?: number
  checkout_ip_prefix_hash?: string | null
}): Promise<payment_row> {

  const { data, error } = await get_supabase()
    .from('payments')
    .insert({
      provider            : 'paypal',
      type                : params.type,
      order_id            : params.order_id ?? null,
      subscription_id     : params.subscription_id ?? null,
      provider_txn_id     : null,
      account_id          : params.account_id,
      plan                : params.plan,
      months              : params.months,
      duration_days       : params.duration_days,
      amount_cents        : params.amount_cents,
      recurring_amount_cents: params.recurring_amount_cents ?? null,
      currency            : params.currency,
      credit_applied_cents: params.credit_applied_cents ?? 0,
      discount_pct        : params.discount_pct ?? 0,
      checkout_ip_prefix_hash: params.checkout_ip_prefix_hash ?? null,
      status              : 'created',
    })
    .select()
    .single()

  if (error) throw error
  return data as payment_row

}

/**
 * @description look up a payment by its PayPal order id. null when not found.
 * @param {string} order_id
 * @returns {Promise<payment_row | null>}
 */
export async function payment_by_order_id(order_id: string): Promise<payment_row | null> {

  const { data, error } = await get_supabase()
    .from('payments')
    .select('*')
    .eq('order_id', order_id)
    .maybeSingle()

  if (error || !data) return null
  return data as payment_row

}

/**
 * @description atomically flip a pending payment to completed, stamping the money-event id.
 *   race-safe: the `.neq('status','completed')` guard means only the FIRST caller (webhook OR the
 *   capture endpoint) transitions the row and gets it back; the loser gets null and must NOT grant
 *   plan time again. returns the transitioned row, or null if already completed / not found.
 * @param {string} order_id
 * @param {string} provider_txn_id - PayPal capture id
 * @param {string | null} payer_identity_hash
 * @param {string | null} payer_email_hash
 * @returns {Promise<payment_row | null>}
 */
export async function payment_complete_by_order(order_id: string, provider_txn_id: string, payer_identity_hash: string | null, payer_email_hash: string | null): Promise<payment_row | null> {

  try {
    const { data, error } = await get_supabase()
      .from('payments')
      .update({ status: 'completed', provider_txn_id, payer_identity_hash, payer_email_hash, updated_at: new Date().toISOString() })
      .eq('order_id', order_id)
      .eq('status', 'created')
      .select()
      .maybeSingle()

    if (error || !data) return null
    return data as payment_row
  } catch {
    // - unique-violation on provider_txn_id (same capture already recorded elsewhere) → treat as - \\
    // - "already granted", skip. - \\
    return null
  }

}

/**
 * @description record a completed subscription-cycle payment. keyed on provider_txn_id (the PayPal
 *   sale id) via the unique index, so a replayed webhook inserts nothing and returns null — the caller
 *   grants a cycle only when a row is actually inserted.
 * @param {{ account_id, subscription_id, provider_txn_id, plan, duration_days, amount_cents, currency }} params
 * @returns {Promise<payment_row | null>} the inserted row, or null if this txn was already recorded
 */
export async function payment_insert_cycle(params: {
  account_id     : string
  subscription_id: string
  provider_txn_id: string
  plan           : string
  duration_days  : number
  amount_cents   : number
  recurring_amount_cents: number
  currency       : string
  payer_identity_hash     : string | null
  payer_email_hash        : string | null
  checkout_ip_prefix_hash : string | null
}): Promise<payment_row | null> {

  const { data, error } = await get_supabase()
    .from('payments')
    .insert({
      provider       : 'paypal',
      type           : 'subscription',
      order_id       : null,
      subscription_id: params.subscription_id,
      provider_txn_id: params.provider_txn_id,
      account_id     : params.account_id,
      plan           : params.plan,
      months         : null,
      duration_days  : params.duration_days,
      amount_cents   : params.amount_cents,
      recurring_amount_cents: params.recurring_amount_cents,
      currency       : params.currency,
      payer_identity_hash     : params.payer_identity_hash,
      payer_email_hash        : params.payer_email_hash,
      checkout_ip_prefix_hash : params.checkout_ip_prefix_hash,
      status         : 'completed',
    })
    .select()
    .maybeSingle()

  // - duplicate provider_txn_id → unique violation (23505). the replay is a no-op; return null so the - \\
  // - caller skips the grant. any other error propagates.                                              - \\
  if (error) {
    if ((error as { code?: string }).code === '23505') return null
    throw error
  }
  return (data as payment_row) ?? null

}

/**
 * @description most-recent payment row for a subscription id — used by the webhook to resolve the
 *   account + plan a recurring cycle belongs to (the pending row was written at subscription-create).
 * @param {string} subscription_id
 * @returns {Promise<payment_row | null>}
 */
export async function payment_latest_by_subscription(subscription_id: string): Promise<payment_row | null> {

  const { data, error } = await get_supabase()
    .from('payments')
    .select('*')
    .eq('subscription_id', subscription_id)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()

  if (error || !data) return null
  return data as payment_row

}

/**
 * @description look up a recorded money event by its PayPal capture or sale ID.
 * @param {string} provider_txn_id
 * @returns {Promise<payment_row | null>}
 */
export async function payment_by_provider_txn_id(provider_txn_id: string): Promise<payment_row | null> {

  const { data, error } = await get_supabase()
    .from('payments')
    .select('*')
    .eq('provider_txn_id', provider_txn_id)
    .maybeSingle()

  if (error || !data) return null
  return data as payment_row

}

export interface payment_refund_result {
  ok                    : boolean
  already              ?: boolean
  reason               ?: string
  payment_id           ?: string
  account_id           ?: string
  duration_days        ?: number
  credit_restored_cents?: number
  expiry_date_unix     ?: number
}

/**
 * @description atomically mark one completed payment refunded, revoke its plan duration, and restore
 *   any store credit used by that payment. retries return already=true without applying effects twice.
 * @param {string} payment_id
 * @returns {Promise<payment_refund_result>}
 */
export async function payment_finalize_refund(payment_id: string): Promise<payment_refund_result> {

  const { data, error } = await get_supabase().rpc('billing_finalize_refund', { p_payment_id: payment_id })
  if (error) throw error
  return (data ?? { ok: false, reason: 'unknown' }) as payment_refund_result

}

/**
 * @description update a payment's status (e.g. failed / cancelled / refunded bookkeeping). never
 *   re-opens a completed grant — status transitions that matter for plan time go through the guarded
 *   helpers above.
 * @param {string} id
 * @param {payment_status} status
 * @returns {Promise<void>}
 */
export async function payment_mark_status(id: string, status: payment_status): Promise<void> {

  await get_supabase()
    .from('payments')
    .update({ status, updated_at: new Date().toISOString() })
    .eq('id', id)

}

/**
 * @description newest-first payment history for an account — powers the dashboard billing history.
 * @param {string} account_id
 * @param {number} [limit=20]
 * @returns {Promise<payment_row[]>}
 */
export async function payment_list_by_account(account_id: string, limit = 20): Promise<payment_row[]> {

  const { data, error } = await get_supabase()
    .from('payments')
    .select('*')
    .eq('account_id', account_id)
    .order('created_at', { ascending: false })
    .limit(limit)

  if (error || !data) return []
  return data as payment_row[]

}
