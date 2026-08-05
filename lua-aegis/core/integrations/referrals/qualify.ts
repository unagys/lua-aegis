import * as referrals from '@core/database/dal/referrals'

// - referral qualify hook. only completed payments qualify, and payment idempotency is enforced by db. - \\

/**
 * @description process a completed payment against the buyer's referral. best effort so a referral
 *   failure never blocks the buyer's plan grant.
 * @param {string} account_id
 * @param {string} payment_id
 * @returns {Promise<void>}
 */
export async function try_qualify_referral(account_id: string, payment_id: string): Promise<void> {

  try {
    await referrals.referral_process_payment(account_id, payment_id)
  } catch (e) {
    console.log('[ - REFERRAL - ] payment processing failed:', (e as Error).message, '| account:', account_id)
  }

}
