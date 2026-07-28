// - server-side referral price adjustment. computed in integer cents to avoid float drift, then the   - \\
// - result flows into BOTH the PayPal amount AND the persisted payments.amount_cents so capture +      - \\
// - webhook re-verification (which compares the captured amount to amount_cents) stays tamper-safe.    - \\

export interface checkout_amount_input {
  base_usd        : number   // - server-derived list price for (plan, months) - \\
  discount_pct    : number   // - one-time referred-user discount (0 when none) - \\
  credit_cents    : number   // - the buyer's available store credit balance - \\
  max_credit_ratio: number   // - credit may cover at most this fraction of the post-discount order - \\
  min_charge_usd  : number   // - never let the final charge fall below this - \\
}

export interface checkout_amount {
  final_usd           : number   // - the charge, rounded to cents - \\
  amount_cents        : number   // - the charge in integer cents (what PayPal charges + what we persist) - \\
  discount_pct        : number   // - discount actually applied - \\
  credit_applied_cents: number   // - store credit actually applied (debited at grant) - \\
}

/**
 * @description apply a one-time discount then store credit to a list price, respecting the credit cap
 *   and the minimum charge floor. pure + deterministic — the single source of truth for the discounted
 *   checkout amount. discount stacks first, then credit fills up to max_credit_ratio of what remains.
 * @param {checkout_amount_input} input
 * @returns {checkout_amount}
 */
export function compute_checkout_amount(input: checkout_amount_input): checkout_amount {

  const base_cents = Math.max(0, Math.round(input.base_usd * 100))
  const pct        = Math.min(100, Math.max(0, Math.floor(input.discount_pct)))
  const min_cents  = Math.max(0, Math.round(input.min_charge_usd * 100))

  // - discount first - \\
  const after_discount_cents = Math.round(base_cents * (1 - pct / 100))

  // - credit fills at most max_credit_ratio of the post-discount total, and never drops the charge     - \\
  // - below the floor.                                                                                  - \\
  const max_credit_cents = Math.floor(after_discount_cents * Math.max(0, Math.min(1, input.max_credit_ratio)))
  const credit_room      = Math.max(0, after_discount_cents - min_cents)
  const credit_applied   = Math.min(Math.max(0, Math.floor(input.credit_cents)), max_credit_cents, credit_room)

  const final_cents = after_discount_cents - credit_applied

  return {
    final_usd           : final_cents / 100,
    amount_cents        : final_cents,
    discount_pct        : pct,
    credit_applied_cents: credit_applied,
  }

}
