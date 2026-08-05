// - referral reward economics — the ONE place to tune the numbers. all rewards are designed so the  - \\
// - product never loses money: store credit only ever discounts a real purchase (capped below), and   - \\
// - bonus obfuscations only matter to the free plan (paid tiers are already unlimited).                - \\

// - per qualified referral, the referrer earns: - \\
export const __referral_per_referral_credit_cents = 100   // - $1.00 store credit - \\
export const __referral_per_referral_obf          = 10    // - +10 monthly obfuscation slots - \\

// - the referred new user gets, at signup and on their first successful purchase: - \\
export const __referral_new_user_bonus_obf    = 20        // - +20 obfuscations (free plan cap is 20/mo → doubles it) - \\
export const __referral_new_user_discount_pct = 20        // - 20% off their first purchase - \\

// - verified affiliate rules. basis points keep commission calculations integer-safe. - \\
export const __referral_affiliate_required_customers = 5
export const __referral_affiliate_commission_bps     = 1000
export const __referral_affiliate_payment_limit      = 3
export const __referral_affiliate_maturation_days    = 30
export const __referral_affiliate_min_payout_cents   = 2000
export const __referral_affiliate_reapply_days       = 30
export const __referral_program_version              = 2
export const __referral_risk_max_signups_per_ip      = 3
export const __referral_risk_payments_per_hour       = 10
export const __referral_risk_refund_min_payments     = 5
export const __referral_risk_refund_rate_pct         = 20

// - store credit can cover at most this fraction of any single order, so every sale still nets cash. - \\
export const __referral_max_credit_ratio = 0.5

// - PayPal won't accept a $0 charge; keep a tiny floor. credit is capped by max_credit_ratio well     - \\
// - above this, so this only guards pathological inputs.                                               - \\
export const __referral_min_charge_usd = 0.5

export interface referral_milestone_def {
  count       : number
  credit_cents: number
}

// - milestone bonuses: hitting exactly this many qualified referrals grants a one-time extra credit.  - \\
// - credit-only by design — no permanent free plans (owner constraint). passed to the referral_attribute - \\
// - RPC as jsonb so the award stays atomic.                                                             - \\
export const __referral_milestones: referral_milestone_def[] = [
  { count: 3,  credit_cents: 200  },   // - +$2.00 - \\
  { count: 5,  credit_cents: 300  },   // - +$3.00 - \\
  { count: 10, credit_cents: 500  },   // - +$5.00 - \\
  { count: 25, credit_cents: 1000 },   // - +$10.00 - \\
]

/**
 * @description build the shareable referral link for a code. /join stashes the code in the __atmc__ref
 *   cookie (surviving the Discord OAuth round-trip) then redirects to sign-in.
 * @param {string} origin - absolute origin (e.g. https://luaegis.net)
 * @param {string} code
 * @returns {string}
 */
export function referral_link(origin: string, code: string): string {

  return `${origin}/join?ref=${encodeURIComponent(code)}`

}
