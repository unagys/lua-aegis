// - shared plan-change math — the carryover + expiry rules used by BOTH the invite-code redeem     - \\
// - controller and the PayPal purchase flow. keeping it here means the two paths can never drift on  - \\
// - how a tier change translates into an expiry date.                                                 - \\
import type { account_plan }        from '@/models'
import { plan_rank, plan_value }    from '@/lib/plan_limits'
import { PLAN_MONTHLY_USD,
         is_billable_plan }         from '@/lib/pricing'

const __SECONDS_PER_DAY = 86_400

// - extend/renew only opens this many days before the current expiry. shared by the invite-code      - \\
// - redeem controller and the PayPal checkout so both surfaces enforce the same window.                - \\
export const EXTEND_WINDOW_DAYS = 3

/**
 * @description when a paid, unexpired account is still outside the extend window, returns the unix
 *   second at which extending opens (expiry − window). returns null when extending is allowed now:
 *   free accounts (nothing to extend) and expired accounts (recovery path) always pass.
 * @param {account_plan} current_plan
 * @param {number} expiry_unix
 * @param {number} now_unix
 * @returns {number | null} unix seconds when extend opens, or null if allowed
 */
export function extend_locked_until(current_plan: account_plan, expiry_unix: number, now_unix: number): number | null {

  if (current_plan === 'free') return null
  if (expiry_unix <= now_unix) return null

  const __opens_at = expiry_unix - (EXTEND_WINDOW_DAYS * __SECONDS_PER_DAY)
  return now_unix < __opens_at ? __opens_at : null

}

/**
 * @description true when moving from `current` to `next` raises the tier.
 * @param {account_plan} current
 * @param {account_plan} next
 * @returns {boolean}
 */
export function is_upgrade(current: account_plan, next: account_plan): boolean {

  return plan_rank(next) > plan_rank(current)

}

/**
 * @description purchase-window gate for the PayPal checkout. UPGRADES are allowed any time — the
 *   remaining lower-tier days are value-converted (see upgrade_converted_days), so buying early gains
 *   nothing. same-tier extends and downgrades stay behind the extend window.
 * @param {account_plan} current_plan
 * @param {account_plan} next_plan
 * @param {number} expiry_unix
 * @param {number} now_unix
 * @returns {number | null} unix seconds when the purchase opens, or null if allowed now
 */
export function purchase_locked_until(
  current_plan: account_plan,
  next_plan   : account_plan,
  expiry_unix : number,
  now_unix    : number,
): number | null {

  if (is_upgrade(current_plan, next_plan)) return null
  return extend_locked_until(current_plan, expiry_unix, now_unix)

}

/**
 * @description days of the NEW (higher) tier that the remaining lower-tier days are worth on an
 *   upgrade: remaining × price(current) / price(next), floored. the PRICE ratio (not plan_value) makes
 *   the conversion exactly money-neutral — buy-cheap-then-upgrade always costs the same as buying the
 *   higher tier directly, so there is nothing to arbitrage. 0 when either tier isn't self-serve
 *   billable (free / legacy starter) or nothing remains.
 * @param {account_plan} current_plan
 * @param {account_plan} next_plan
 * @param {number} current_expiry_unix
 * @param {number} now_unix
 * @returns {number} whole days of the new tier
 */
export function upgrade_converted_days(
  current_plan       : account_plan,
  next_plan          : account_plan,
  current_expiry_unix: number,
  now_unix           : number,
): number {

  if (!is_billable_plan(current_plan) || !is_billable_plan(next_plan)) return 0

  const __cur_price  = PLAN_MONTHLY_USD[current_plan]
  const __next_price = PLAN_MONTHLY_USD[next_plan]
  if (!__cur_price || !__next_price) return 0

  const __remaining_days = Math.max(0, (current_expiry_unix - now_unix) / __SECONDS_PER_DAY)
  return Math.floor(__remaining_days * (__cur_price / __next_price))

}

/**
 * @description true when moving from `current` to `next` lowers the tier. free → any-paid is always
 *   an upgrade (rank 0), so this only fires for real downgrades between paid tiers.
 * @param {account_plan} current
 * @param {account_plan} next
 * @returns {boolean}
 */
export function is_downgrade(current: account_plan, next: account_plan): boolean {

  return plan_rank(next) < plan_rank(current)

}

/**
 * @description proportional day carryover kept when downgrading: the remaining days on the higher
 *   tier are scaled by plan_value(next) / plan_value(current) (< 1), so a user keeps less than a full
 *   day for each remaining day. clamped at 0 so an expired account never goes negative; returns 0 when
 *   the current tier has no value (free) to avoid div-by-zero.
 * @param {account_plan} current_plan
 * @param {account_plan} next_plan
 * @param {number} current_expiry_unix
 * @param {number} now_unix
 * @returns {number} whole bonus days to add on top of the new term
 */
export function carryover_days(
  current_plan       : account_plan,
  next_plan          : account_plan,
  current_expiry_unix: number,
  now_unix           : number,
): number {

  const __current_val = plan_value(current_plan)
  if (__current_val === 0) return 0

  const __remaining_days = Math.max(0, (current_expiry_unix - now_unix) / __SECONDS_PER_DAY)
  const __ratio          = plan_value(next_plan) / __current_val
  return Math.floor(__remaining_days * __ratio)

}

export interface purchase_expiry_result {
  final_expiry_unix : number
  extra_days_carried: number
  is_downgrade      : boolean
}

/**
 * @description compute the expiry after a PAID purchase of `next_plan` for `term_days`.
 *   - same tier or upgrade: the term STACKS on top of any remaining time (extend from the later of
 *     now / current expiry) so a paying customer never loses days by renewing early.
 *   - downgrade: anchored at now plus the term, plus proportional carryover — mirrors the redeem
 *     controller's downgrade rule so both surfaces behave identically.
 * @param {{ current_plan, current_expiry_unix, next_plan, term_days, now_unix }} params
 * @returns {purchase_expiry_result}
 */
export function compute_purchase_expiry(params: {
  current_plan       : account_plan
  current_expiry_unix: number
  next_plan          : account_plan
  term_days          : number
  now_unix           : number
}): purchase_expiry_result {

  const { current_plan, current_expiry_unix, next_plan, term_days, now_unix } = params
  const __down     = is_downgrade(current_plan, next_plan)
  const __term_sec = term_days * __SECONDS_PER_DAY

  if (__down) {
    const __carried = carryover_days(current_plan, next_plan, current_expiry_unix, now_unix)
    return {
      final_expiry_unix : now_unix + __term_sec + (__carried * __SECONDS_PER_DAY),
      extra_days_carried: __carried,
      is_downgrade      : true,
    }
  }

  // - upgrade with time remaining: anchor at now and add the value-converted remainder (< 1 ratio). - \\
  // - a paying upgrader keeps the value of what's left, never a 1:1 day transfer to the pricier tier. - \\
  if (is_upgrade(current_plan, next_plan) && current_expiry_unix > now_unix) {
    const __converted = upgrade_converted_days(current_plan, next_plan, current_expiry_unix, now_unix)
    return {
      final_expiry_unix : now_unix + __term_sec + (__converted * __SECONDS_PER_DAY),
      extra_days_carried: __converted,
      is_downgrade      : false,
    }
  }

  // - same tier (or nothing remaining): stack on top of remaining time / now. - \\
  const __anchor = Math.max(now_unix, current_expiry_unix)
  return {
    final_expiry_unix : __anchor + __term_sec,
    extra_days_carried: 0,
    is_downgrade      : false,
  }

}
