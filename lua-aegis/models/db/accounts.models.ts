import type { account_plan } from '@/models/idx/account.models'

// - accounts DB row interface - \\

// - account suspension state. 'banned' is rejected at api_key_gate + dashboard login (migration 077). - \\
export type account_status = 'active' | 'banned'

export interface account_invite_history_entry {
  invite_code: string
  plan       : account_plan
  invited_by : string
  redeemed_at: number
}

export interface account_record {
  id              : string
  // - migration 108: Discord is now optional. null = email/password account with no linked Discord. - \\
  discord_id      : string | null
  username        : string
  handle          : string | null
  email           : string | null
  avatar          : string | null
  // - migration 109: user-uploaded custom avatar, stored as a relative app path                       - \\
  // - `/avatars/{id}?v={ts}` (bytes live in private R2 at avatars/{id}, streamed by GET /avatars/[id]). - \\
  // - SEPARATE from `avatar` (the Discord hash) so a Discord re-sync on login never clobbers an         - \\
  // - uploaded avatar. null = no upload. resolved into the renderable url by lib/account_avatar.         - \\
  custom_avatar_url?: string | null
  plan            : account_plan
  status          : account_status
  banned_at       : number | null
  ban_reason      : string | null
  api_key         : string | null
  api_key_rotated_at: number
  // - migration 108: email/password auth. all optional so reads of pre-108 rows + the account_create  - \\
  // - Omit insert don't require them (DB carries the DEFAULTs). password_hash null = not-yet-set.      - \\
  // - email_verified gates login + the forced-migration read-only softener; cred_epoch bumps on every - \\
  // - reset/change to invalidate older sessions (checked at /auth/me); pending_invite_code is the      - \\
  // - license key entered at signup, consumed at verification.                                          - \\
  password_hash      ?: string | null
  email_verified     ?: boolean
  cred_epoch         ?: number
  pending_invite_code?: string | null
  server_region   : string
  reg_date_unix   : number
  expiry_date_unix: number
  invite_history  : account_invite_history_entry[]
  // - per-owner opaque token for the /ads/postback/<token> URL pasted into providers - \\
  // - that use server-to-server postback (Lootlabs). lazy-created via ensure_postback_token. - \\
  postback_token  ?: string | null
  // - monthly obfuscation quota counter (migration 078). obf_count = consumed this UTC-month, - \\
  // - obf_period = stored period in 'YYYY-MM' format (null until first consume). atomically       - \\
  // - mutated via account_try_consume_obfuscation / account_refund_obfuscation RPCs.               - \\
  obf_count      ?: number | null
  obf_period     ?: string | null
  // - referral program (migration 120). referral_code = this account's own share code (null until    - \\
  // - lazily generated); referred_by = the referrer's account uuid, set-once at signup. balances:      - \\
  // - referral_credit_cents = store credit spendable at checkout; obf_bonus = extra monthly obfuscation - \\
  // - slots stacked on top of the plan cap; first_purchase_discount_pct = one-time referred-user        - \\
  // - discount (15 → 0 after the first purchase grants).                                                 - \\
  referral_code              ?: string | null
  referred_by                ?: string | null
  referral_credit_cents      ?: number | null
  obf_bonus                  ?: number | null
  first_purchase_discount_pct?: number | null
  created_at      : string
  updated_at      : string
}
