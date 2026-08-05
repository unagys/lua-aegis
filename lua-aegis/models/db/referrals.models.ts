// - referral_events DB row interface (migration 120). one row per referred account (referred_id is  - \\
// - unique). status walks pending → qualified (referrer paid out) → reversed (buyer refunded). the     - \\
// - awarded amounts are stamped for auditability at qualify time.                                       - \\

export type referral_status = 'pending' | 'qualified' | 'reversed'
export type referral_reward_mode = 'standard' | 'cash'
export type referral_affiliate_status = 'standard' | 'under_review' | 'verified' | 'suspended' | 'rejected'

export interface referral_event_row {
  id                  : string
  referrer_id         : string
  referred_id         : string
  status              : referral_status
  credit_awarded_cents: number
  obf_awarded         : number
  created_at          : string   // - timestamptz iso - \\
  qualified_at        : string | null
  reward_mode               : referral_reward_mode
  program_version           : number
  qualifying_payment_id     : string | null
  attribution_ip_prefix_hash: string | null
  base_credit_awarded_cents : number
  milestone_credit_cents    : number
  reversed_at               : string | null
  reverse_reason            : string | null
}

export interface referral_affiliate_row {
  account_id             : string
  status                 : referral_affiliate_status
  primary_channel        : string | null
  source_url             : string | null
  promotion_description  : string | null
  program_version        : number
  terms_accepted_at      : string | null
  applied_at             : string | null
  reviewed_at            : string | null
  rejected_at            : string | null
  suspended_at           : string | null
  review_reason          : string | null
  payout_email_encrypted : string | null
  payout_email_hash      : string | null
  payout_email_masked    : string | null
  created_at             : string
  updated_at             : string
}

export type referral_commission_status = 'pending' | 'quarantined' | 'reversed'

export interface referral_commission_row {
  id                   : string
  referrer_id          : string
  referred_id          : string
  referral_event_id    : string
  payment_id           : string
  payment_sequence     : number
  captured_basis_cents : number
  commission_bps       : number
  commission_cents     : number
  status               : referral_commission_status
  risk_reason          : string | null
  matures_at           : string
  created_at           : string
  released_at          : string | null
  reversed_at          : string | null
  reverse_reason       : string | null
}

export interface referral_cash_wallet_row {
  account_id            : string
  balance_cents         : number
  lifetime_earned_cents : number
  created_at            : string
  updated_at            : string
}

export type referral_cash_ledger_kind = 'earn' | 'payout' | 'clawback' | 'adjust'

export interface referral_cash_ledger_row {
  id              : string
  account_id      : string
  kind            : referral_cash_ledger_kind
  amount_cents    : number
  ref             : string | null
  idempotency_key : string | null
  created_at      : string
}

export type referral_payout_status = 'pending' | 'paid' | 'failed' | 'reversed'

export interface referral_payout_row {
  id                           : string
  account_id                   : string
  amount_cents                 : number
  currency                     : string
  status                       : referral_payout_status
  provider                     : 'paypal'
  provider_ref                 : string | null
  destination_email_encrypted : string
  destination_email_hash      : string
  destination_email_masked    : string
  created_at                   : string
  updated_at                   : string
  paid_at                      : string | null
}
