// - referral_events DB row interface (migration 120). one row per referred account (referred_id is  - \\
// - unique). status walks pending → qualified (referrer paid out) → reversed (buyer refunded). the     - \\
// - awarded amounts are stamped for auditability at qualify time.                                       - \\

export type referral_status = 'pending' | 'qualified' | 'reversed'

export interface referral_event_row {
  id                  : string
  referrer_id         : string
  referred_id         : string
  status              : referral_status
  credit_awarded_cents: number
  obf_awarded         : number
  created_at          : string   // - timestamptz iso - \\
  qualified_at        : string | null
}
