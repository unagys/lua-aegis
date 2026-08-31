// - server-side pricing — the ONLY source of truth for how much a plan costs. checkout controllers  - \\
// - derive the PayPal charge amount from here and NEVER from the client body, so a tampered request   - \\
// - can't buy Max for a penny. mirrors the display prices in lib/marketing_content.ts.                 - \\
import type { account_plan } from '@/models'

// - only these three tiers are sold self-serve. 'free' is the entry tier (no purchase) and 'starter'  - \\
// - is a legacy alias kept in the enum but not offered on the pricing surface.                          - \\
export type billable_plan = Exclude<account_plan, 'free' | 'starter'>

// - monthly USD price per tier — the DISCOUNTED launch price, and the amount PayPal actually charges. - \\
export const PLAN_MONTHLY_USD: Record<billable_plan, number> = {
  pro     : 5,
  pro_plus: 9,
  max     : 18,
}

// - display pricing: IDR is the public price; USD stays here only because PayPal charges it today.     - \\
// - keep both values explicit so the checkout can disclose the provider currency without guessing.    - \\
export interface plan_price_display {
  usd         : number   // - discounted monthly USD (matches PLAN_MONTHLY_USD) - \\
  usd_original: number   // - pre-discount USD, rendered struck-through - \\
  idr         : string   // - discounted IDR label shown as the product price - \\
  idr_original: string   // - pre-discount IDR label shown struck-through - \\
}

export const PLAN_PRICING: Record<billable_plan, plan_price_display> = {
  pro     : { usd: 5,  usd_original: 11, idr: 'Rp50.000',  idr_original: 'Rp179.000' },
  pro_plus: { usd: 9,  usd_original: 22, idr: 'Rp150.000', idr_original: 'Rp359.000' },
  max     : { usd: 18, usd_original: 45, idr: 'Rp300.000', idr_original: 'Rp735.000' },
}

const __CURRENCY        = 'USD'
const __DAYS_PER_MONTH  = 30

// - one-time purchase term. term selection is retired for now, so checkout is a single 1-month grant   - \\
// - at the discounted monthly price.                                                                   - \\
interface __term_def {
  months       : number
  duration_days: number
}

const __ONE_TIME_TERMS: __term_def[] = [
  { months: 1, duration_days: 30 },
]

export interface pricing_option {
  plan         : billable_plan
  months       : number
  duration_days: number
  // - integer USD total for the whole term. formatted to a PayPal amount string via amount_string().  - \\
  price_usd    : number
  currency     : string
}

/**
 * @description true when a plan string is one of the three self-serve billable tiers.
 * @param {string} plan
 * @returns {boolean}
 */
export function is_billable_plan(plan: string): plan is billable_plan {

  return plan === 'pro' || plan === 'pro_plus' || plan === 'max'

}

/**
 * @description full list of one-time purchase options (every billable plan × every term). the UI
 *   renders from this; the server re-derives the price for the requested (plan, months) pair rather
 *   than trusting a client-sent amount.
 * @returns {pricing_option[]}
 */
export function list_one_time_options(): pricing_option[] {

  const out: pricing_option[] = []
  for (const plan of Object.keys(PLAN_MONTHLY_USD) as billable_plan[]) {
    for (const term of __ONE_TIME_TERMS) {
      out.push({
        plan,
        months       : term.months,
        duration_days: term.duration_days,
        price_usd    : PLAN_MONTHLY_USD[plan] * term.months,
        currency     : __CURRENCY,
      })
    }
  }
  return out

}

/**
 * @description resolve the authoritative price for a one-time (plan, months) pair. returns null when
 *   the plan isn't billable or the term isn't offered — callers reject the checkout on null.
 * @param {string} plan
 * @param {number} months
 * @returns {pricing_option | null}
 */
export function get_one_time_option(plan: string, months: number): pricing_option | null {

  if (!is_billable_plan(plan)) return null
  const term = __ONE_TIME_TERMS.find(t => t.months === months)
  if (!term) return null

  return {
    plan,
    months       : term.months,
    duration_days: term.duration_days,
    price_usd    : PLAN_MONTHLY_USD[plan] * term.months,
    currency     : __CURRENCY,
  }

}

/**
 * @description monthly USD price for a billable plan — the recurring charge for a subscription.
 * @param {billable_plan} plan
 * @returns {number}
 */
export function plan_monthly_usd(plan: billable_plan): number {

  return PLAN_MONTHLY_USD[plan]

}

/**
 * @description days granted per subscription billing cycle (one month).
 * @returns {number}
 */
export function subscription_cycle_days(): number {

  return __DAYS_PER_MONTH

}

/**
 * @description format an integer/float USD amount as a PayPal money string ('11' → '11.00'). PayPal
 *   requires exactly two decimal places on USD amounts.
 * @param {number} amount
 * @returns {string}
 */
export function amount_string(amount: number): string {

  return amount.toFixed(2)

}

/**
 * @description the currency code all charges are denominated in.
 * @returns {string}
 */
export function pricing_currency(): string {

  return __CURRENCY

}
