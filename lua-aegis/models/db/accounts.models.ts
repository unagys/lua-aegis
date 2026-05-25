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
  discord_id      : string
  username        : string
  handle          : string | null
  email           : string | null
  avatar          : string | null
  plan            : account_plan
  status          : account_status
  banned_at       : number | null
  ban_reason      : string | null
  api_key         : string | null
  api_key_rotated_at: number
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
  created_at      : string
  updated_at      : string
}
