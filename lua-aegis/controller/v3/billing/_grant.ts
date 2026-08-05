import * as account_registry         from '@core/database/dal/account_registry'
import { account_push_invite_history } from '@core/database/dal/accounts'
import { try_qualify_referral }        from '@core/integrations/referrals/qualify'
import * as plan_math                  from '@/lib/billing/plan_math'
import type { account_plan }           from '@/models'
import type { payment_row }            from '@/models/db'

// - shared plan-grant step for a COMPLETED payment. both the capture endpoint and the webhook call    - \\
// - this after they win the race-safe "complete" transition, so plan time is granted exactly once and - \\
// - identically regardless of which path confirmed the money.                                          - \\

export interface grant_result {
  plan            : account_plan
  expiry_date_unix: number
}

/**
 * @description grant the plan time bought by a completed payment: computes the stacking expiry (via
 *   the shared plan_math rules), updates the account registry, and appends a billing entry to the
 *   account's invite_history so the dashboard "history" surfaces the purchase alongside redeems.
 * @param {payment_row} payment - a payment row already transitioned to completed
 * @returns {Promise<grant_result | null>} the new plan + expiry, or null if the account is gone
 */
export async function grant_payment(payment: payment_row): Promise<grant_result | null> {

  const account = await account_registry.registry_by_uuid(payment.account_id)
  if (!account) return null

  const __now = Math.floor(Date.now() / 1000)
  const next  = payment.plan as account_plan

  const result = plan_math.compute_purchase_expiry({
    current_plan       : account.plan,
    current_expiry_unix: account.expiry_date_unix,
    next_plan          : next,
    term_days          : payment.duration_days,
    now_unix           : __now,
  })

  await account_registry.registry_update_plan(payment.account_id, next, result.final_expiry_unix)

  // - reference points at the money-event id so the history row is traceable back to PayPal. - \\
  const __ref = payment.provider_txn_id ?? payment.order_id ?? payment.subscription_id ?? payment.id
  await account_push_invite_history(payment.account_id, {
    invite_code: `PAYPAL:${__ref}`,
    plan       : next,
    invited_by : 'paypal',
    redeemed_at: __now,
  }).catch(() => {})

  // - settle referral (migration 120). the store credit + one-time discount were already RESERVED       - \\
  // - atomically at checkout create (referral_reserve_checkout), so we do NOT debit again here — that    - \\
  // - would double-charge the credit. we only qualify the buyer's OWN referral: a completed PURCHASE is  - \\
  // - the sole qualifying action (free actions like keygen/obfuscate no longer pay out, killing          - \\
  // - alt-farming). best-effort so a referral hiccup never un-grants the plan.                           - \\
  await try_qualify_referral(payment.account_id, payment.id)

  return { plan: next, expiry_date_unix: result.final_expiry_unix }

}
