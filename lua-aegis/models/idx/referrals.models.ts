// - referral API DTOs — the shapes the dashboard /settings/referral tab consumes. mapped from the DB - \\
// - rows + reward config in controller/v3/referrals/_shape.ts.                                          - \\

export type referral_range = 'weekly' | 'all_time'

// - a single milestone target and whether the referrer has already crossed it. - \\
export interface referral_milestone {
  count       : number   // - qualified referrals needed - \\
  credit_cents: number   // - one-time bonus credit awarded at this threshold - \\
  reached     : boolean
}

// - the referrer's own referral dashboard: share link, stats, reward balances, and the reward rules  - \\
// - (surfaced so the "how it works" copy stays in sync with lib/referral/config.ts).                   - \\
export interface referral_overview {
  code               : string
  link               : string
  referred_total     : number
  qualified_count    : number
  pending_count      : number
  credit_cents       : number
  obf_bonus          : number
  // - reward rules (from config) so the UI renders real numbers, not hardcoded copy - \\
  per_referral_credit_cents: number
  per_referral_obf         : number
  new_user_bonus_obf       : number
  new_user_discount_pct    : number
  milestones               : referral_milestone[]
}

// - one leaderboard row. is_you marks the caller's own entry so the UI can highlight it. - \\
export interface referral_leaderboard_entry {
  rank           : number
  username       : string
  avatar_url     : string | null
  qualified_count: number
  is_you         : boolean
}

export interface referral_leaderboard {
  range  : referral_range
  entries: referral_leaderboard_entry[]
  you   ?: referral_leaderboard_entry | null
}
