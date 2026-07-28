import * as referrals from '@core/database/dal/referrals'

// - referral qualify hook — fire after a real action by an account (obfuscate / key-gen / purchase).  - \\
// - cheaply no-ops when the account has no pending referral, and never throws, so hot paths stay safe. - \\

/**
 * @description qualify the acting account's pending referral (if any) so the referrer gets paid. best
 *   effort — swallows all errors and awaits a single cheap RPC that no-ops when nothing is pending.
 * @param {string} account_id - the account that just performed a qualifying action
 * @returns {Promise<void>}
 */
export async function try_qualify_referral(account_id: string): Promise<void> {

  try {
    await referrals.referral_attribute(account_id)
  } catch (e) {
    console.log('[ - REFERRAL - ] qualify failed:', (e as Error).message, '| account:', account_id)
  }

}
