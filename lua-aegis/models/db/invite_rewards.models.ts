// - invite rewards DB row interfaces (migration 125). the end-user invite layer: a whitelist holder   - \\
// - in a project's Discord server invites a friend; the inviter earns an owner-configured reward once  - \\
// - the invited account qualifies (default: extra whitelist days). separate from the platform          - \\
// - referral (dev→dev) and invite_codes (admin).                                                       - \\

export type invite_qualify_mode = 'join' | 'redeem' | 'redeem_exec'
export type invite_reward_type  = 'whitelist_days' | 'free_key' | 'discord_role' | 'points' | 'cash'
export type invite_status       = 'pending' | 'qualified' | 'reversed'

// - the two economy currencies a wallet / ledger can hold. points redeem into a concrete reward;         - \\
// - cash is paid out. legacy reward_types never touch a wallet.                                           - \\
export type invite_reward_currency = 'points' | 'cash'
export type invite_cash_currency_code = string

// - a concrete reward that points convert INTO on redeem (a subset of reward_type — never points/cash).  - \\
export type invite_redeem_reward_type = 'whitelist_days' | 'free_key' | 'discord_role'

export type invite_wallet_ledger_kind = 'earn' | 'redeem' | 'payout' | 'clawback' | 'adjust'
export type invite_payout_status      = 'pending' | 'paid' | 'failed' | 'reversed'

// - a single milestone bonus: when the inviter's qualified-count hits `count`, add `bonus` on top of   - \\
// - the base reward for that one qualify.                                                              - \\
export interface invite_milestone {
  count: number
  bonus: number
}

export interface invite_reward_config_row {
  project_id                  : string
  enabled                     : boolean
  slug                        : string
  slug_token                  : string
  qualify_mode                : invite_qualify_mode
  reward_type                 : invite_reward_type
  reward_amount               : number
  milestones                  : invite_milestone[]
  per_inviter_cap             : number
  min_invitee_account_age_days: number
  invitee_bonus_enabled       : boolean
  invitee_bonus_amount        : number
  reward_role_id              : string | null
  rules_text                  : string | null
  invite_channel_id           : string | null
  reward_currency             : invite_reward_currency
  cash_currency_code          : invite_cash_currency_code
  rate_per_invite             : number
  redeem_reward_type          : invite_redeem_reward_type
  points_per_unit             : number
  budget_cap                  : number
  budget_spent                : number
  payout_enabled              : boolean
  min_payout_threshold        : number
  maturation_days             : number
  // - farm caps (migration 131). 0 disables the cap. - \\
  max_per_ip_prefix           : number
  max_qualify_per_hour        : number
  payout_provider             : string
  created_at                  : string
  updated_at                  : string
}

// - per-(project, inviter) wallet (migration 126). balance is spendable; lifetime_earned drives the       - \\
// - leaderboard and never decreases.                                                                      - \\
export interface invite_wallet_row {
  project_id      : string
  owner_discord_id: string
  balance         : number
  lifetime_earned : number
  currency        : invite_reward_currency
  currency_code   : invite_cash_currency_code | null
  created_at      : string
  updated_at      : string
}

// - append-only wallet audit row (migration 126). - \\
export interface invite_wallet_ledger_row {
  id              : string
  project_id      : string
  owner_discord_id: string
  kind            : invite_wallet_ledger_kind
  amount          : number
  currency        : invite_reward_currency
  currency_code   : invite_cash_currency_code | null
  ref             : string | null
  idempotency_key : string | null
  created_at      : string
}

// - a cash payout request (migration 126). - \\
export interface invite_payout_row {
  id              : string
  project_id      : string
  owner_discord_id: string
  amount          : number
  currency        : invite_reward_currency
  currency_code   : invite_cash_currency_code
  status          : invite_payout_status
  provider        : string
  provider_ref    : string | null
  created_at      : string
  updated_at      : string
  paid_at         : string | null
}

export interface invite_link_row {
  invite_code     : string
  project_id      : string
  guild_id        : string
  owner_discord_id: string
  created_at      : string
}

export interface invite_attribution_row {
  id                : string
  project_id        : string
  invitee_discord_id: string
  inviter_discord_id: string
  status            : invite_status
  reward_type       : invite_reward_type | null
  reward_amount     : number
  invite_code       : string | null
  created_at        : string
  qualified_at      : string | null
}

// - shape returned by the invite_try_qualify RPC (migration 125). free_key / discord_role are          - \\
// - fulfilled by the caller when the matching needs_* flag is set.                                     - \\
export interface invite_qualify_result {
  qualified         : boolean
  reason           ?: string
  capped           ?: boolean
  // - farm caps from migration 131. the attribution still qualifies (the invitee did nothing wrong) - \\
  // - but pays nothing, so the caller must skip fulfilment and the reward DM.                        - \\
  cluster_capped   ?: boolean
  velocity_capped  ?: boolean
  budget_exhausted ?: boolean
  inviter_discord_id?: string
  invite_code      ?: string | null
  reward_type      ?: invite_reward_type
  reward_amount    ?: number
  applied_days     ?: number
  needs_key        ?: boolean
  needs_role       ?: boolean
  reward_role_id   ?: string | null
  guild_id         ?: string | null
  currency         ?: invite_reward_currency
  currency_code    ?: invite_cash_currency_code | null
  wallet_balance   ?: number
}

// - shape returned by invite_reverse_attribution (migration 131). - \\
export interface invite_reverse_result {
  reversed          : boolean
  reason           ?: string
  clawed_back      ?: number
  deficit          ?: number
  matured          ?: boolean
  inviter_discord_id?: string
}

// - shape returned by invite_wallet_redeem (migration 126). free_key / discord_role fulfilled by caller. - \\
export interface invite_redeem_result {
  ok            : boolean
  reason       ?: string
  redeem_type  ?: invite_redeem_reward_type
  units        ?: number
  spent        ?: number
  balance      ?: number
  cost         ?: number
  applied_days ?: number
  needs_key    ?: boolean
  needs_role   ?: boolean
  reward_role_id?: string | null
  guild_id     ?: string | null
}

// - shape returned by invite_payout_request (migration 126). - \\
export interface invite_payout_result {
  ok        : boolean
  reason   ?: string
  payout_id?: string
  amount   ?: number
  balance  ?: number
  matured  ?: number
  min      ?: number
  currency_code?: invite_cash_currency_code
}

// - one leaderboard row from invite_leaderboard (migration 126). - \\
export interface invite_leaderboard_db_row {
  inviter_discord_id: string
  qualified_count   : number
  lifetime_earned   : number
}
