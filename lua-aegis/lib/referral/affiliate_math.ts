import { __referral_affiliate_commission_bps,
         __referral_affiliate_payment_limit,
         __referral_milestones,
         __referral_new_user_discount_pct,
         __referral_per_referral_credit_cents,
         __referral_per_referral_obf } from '@/lib/referral/config'

export interface standard_referral_estimate {
  base_credit_cents      : number
  milestone_credit_cents : number
  total_credit_cents     : number
  bonus_obfuscations     : number
  reached_milestones     : number[]
}

/**
 * @description estimate standard store credit, obfuscations, and reached milestone bonuses.
 * @param {number} customers
 * @returns {standard_referral_estimate}
 */
export function estimate_standard_referral(customers: number): standard_referral_estimate {

  const count       = Math.max(0, Math.floor(customers))
  const reached     = __referral_milestones.filter(milestone => count >= milestone.count)
  const base_credit = count * __referral_per_referral_credit_cents
  const milestone   = reached.reduce((total, item) => total + item.credit_cents, 0)

  return {
    base_credit_cents      : base_credit,
    milestone_credit_cents : milestone,
    total_credit_cents     : base_credit + milestone,
    bonus_obfuscations     : count * __referral_per_referral_obf,
    reached_milestones     : reached.map(item => item.count),
  }

}

/**
 * @description estimate affiliate commission using a discounted first payment and full-price renewals.
 * @param {number} customers
 * @param {number} plan_price_usd
 * @param {number} successful_payments
 * @returns {number} commission in USD
 */
export function estimate_affiliate_commission(customers: number, plan_price_usd: number, successful_payments: number): number {

  const count      = Math.max(0, Math.floor(customers))
  const payments   = Math.min(__referral_affiliate_payment_limit, Math.max(1, Math.floor(successful_payments)))
  const first      = plan_price_usd * (1 - __referral_new_user_discount_pct / 100)
  const renewals   = plan_price_usd * Math.max(0, payments - 1)
  const commission = count * (__referral_affiliate_commission_bps / 10_000) * (first + renewals)

  return Math.round(commission * 100) / 100

}
