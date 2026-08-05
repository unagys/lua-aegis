// - referral API DTOs — the shapes the dashboard /settings/referral tab consumes. mapped from the DB - \\
// - rows + reward config in controller/v3/referrals/_shape.ts.                                          - \\

export type referral_range = 'weekly' | 'all_time'
export type affiliate_status = 'standard' | 'under_review' | 'verified' | 'suspended' | 'rejected'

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
  affiliate                : referral_affiliate_summary
  cash                     : referral_cash_summary
  credit_adjustment_cents  : number
}

export interface referral_affiliate_summary {
  status             : affiliate_status
  cleared_customers  : number
  required_customers : number
  progress_pct       : number
  eligible           : boolean
  can_apply          : boolean
  applied_at         : string | null
  reviewed_at        : string | null
  rejected_at        : string | null
  reapply_at         : string | null
  commission_bps     : number
  payment_limit      : number
  maturation_days    : number
  minimum_payout_cents: number
}

export interface referral_cash_summary {
  pending_cents         : number
  matured_cents         : number
  quarantined_cents     : number
  reserved_cents        : number
  paid_cents            : number
  balance_cents         : number
  lifetime_earned_cents : number
  payout_email_masked   : string | null
}

export interface referral_cash_ledger_entry {
  id           : string
  kind         : 'earn' | 'payout' | 'clawback' | 'adjust'
  amount_cents : number
  reference    : string | null
  created_at   : string
}

export interface referral_cash_ledger_page {
  entries    : referral_cash_ledger_entry[]
  next_before: string | null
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
