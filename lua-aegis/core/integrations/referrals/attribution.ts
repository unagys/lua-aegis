import * as referrals from '@core/database/dal/referrals'
import * as referral_identity from '@core/security/referral_identity'
import { __referral_new_user_bonus_obf,
         __referral_new_user_discount_pct } from '@/lib/referral/config'

// - signup-side referral attribution — resolve a share code to its referrer and attach a brand-new    - \\
// - referred account (set-once). blocks self-referral. best-effort, never throws, so a referral hiccup - \\
// - can never break sign-in.                                                                            - \\

/**
 * @description attach a newly-created account to the referrer named by a share code, granting the
 *   new-user bonus obfuscations + first-purchase discount. no-ops on unknown code, self-referral, or an
 *   already-attached account.
 * @param {{ ref_code: string | null; new_account_id: string; new_account_discord_id: string | null; trusted_ip: string }} input
 * @returns {Promise<void>}
 */
export async function attribute_signup_referral(input: {
  ref_code              : string | null
  new_account_id        : string
  new_account_discord_id: string | null
  trusted_ip            : string
}): Promise<void> {

  const code = (input.ref_code ?? '').trim().toUpperCase()
  if (!code) return

  try {
    const referrer = await referrals.referral_by_code(code)
    if (!referrer) return

    // - self-referral guard: same account, or the same Discord identity behind a fresh account. - \\
    if (referrer.id === input.new_account_id) return
    if (input.new_account_discord_id && referrer.discord_id === input.new_account_discord_id) return

    const attribution_ip_prefix_hash = await referral_identity.referral_ip_prefix_hash(input.trusted_ip)

    await referrals.referral_link_new_user({
      referred_id                : input.new_account_id,
      referrer_id                : referrer.id,
      bonus_obf                  : __referral_new_user_bonus_obf,
      discount_pct               : __referral_new_user_discount_pct,
      attribution_ip_prefix_hash,
    })
  } catch (e) {
    console.log('[ - REFERRAL - ] signup attribution failed:', (e as Error).message)
  }

}
