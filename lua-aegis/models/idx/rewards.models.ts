import type { account_detail    } from '@/models/idx/account.models'
import type { reward_region_stat } from '@/models/idx/analytics.models'
import type { reward_pie_stat   } from '@/models/idx/analytics.models'

// - rewards API types - \\

// - canonical 9-provider union. matches the UI's __provider_options at - \\
// - app/(dashboard)/rewards/page.tsx and the PROVIDER_ADAPTERS registry  - \\
// - keys at core/integrations/rewards/index.ts. single source of truth.   - \\
export type reward_provider =
  | 'Linkvertise'
  | 'Work.ink'
  | 'Lootlabs'
  | 'Shrtfly'
  | 'ShortJambo'
  | 'Cuty.io'
  | 'ShrinkEarn'
  | 'Rinku.pro'
  | 'Lockr.so'
  | 'BstShrt'
  | 'Demo'                                 // - dev-only: skips ads, auto-redirects to /ads/callback - \\

export const __reward_provider_ids: readonly reward_provider[] = [
  'Linkvertise', 'Work.ink', 'Lootlabs',
  'Shrtfly', 'ShortJambo', 'Cuty.io', 'ShrinkEarn',
  'Rinku.pro', 'Lockr.so', 'BstShrt',
  'Demo',
] as const

export type reward_blacklist_kind = 'visitor' | 'ip' | 'discord' | 'asn'

export interface reward_checkpoint_settings {
  token       : string
  anti_bypass : boolean
  // - per-provider sub-flags. e.g. Lootlabs surfaces 'lootlabs_advanced' here for the - \\
  // - Postback API toggle alongside the basic anti_bypass (Redirect API) toggle.       - \\
  flags      ?: Record<string, unknown>
}

export interface reward_checkpoint_stats {
  completed: number
  canceled : number
  avg_time : number
}

export interface reward_checkpoint {
  uuid        : string
  name        : string
  finish_token: string
  url         : string
  provider    : reward_provider
  settings    : reward_checkpoint_settings
  stats       : reward_checkpoint_stats
}

export interface reward_settings {
  reward_duration       : number
  allow_extend          : boolean
  max_keys              : number
  max_hours             : number
  allow_forget          : boolean
  block_vpn             : boolean
  block_incognito       : boolean
  block_adblock         : boolean
  require_dc_oauth2     : boolean
  require_discord_server: boolean
  require_server_tag    : boolean
  discord_server_id     : string | null
  discord_server_invite : string | null
  fingerprinting        : boolean
  blocked_browsers      : string[]
  blocked_countries     : string[]
  cooldown              : number
}

export interface reward_target_project {
  uuid: string
  name: string
}

export interface reward_item_api {
  uuid          : string
  name          : string
  link          : string
  active        : boolean
  start_token   : string
  settings      : reward_settings
  target_project: reward_target_project
  checkpoints   : reward_checkpoint[]
}

export interface reward_chart_day {
  date    : string
  finished: number
  canceled: number
}

export interface reward_analytics {
  registered_visitor: number
  total_completed   : number
  canceled          : number
  blacklisted       : number
  chart_activity    : reward_chart_day[]
  top_region        : reward_region_stat[]
  tab_type          : reward_pie_stat[]
  vpn_status        : reward_pie_stat[]
  top_browser       : reward_pie_stat[]
}

export interface rewards_response {
  account  : account_detail
  projects : { uuid: string; name: string; desc: string }[]
  rewards  : reward_item_api[]
  analytics: reward_analytics
}

// !!! ADMIN API SHAPES (per controller/v3/rewards/v3.rewards_crud.controller.ts) !!! \\

export interface reward_credential_api {
  uuid      : string
  provider  : reward_provider
  label     : string
  config    : Record<string, unknown>
  is_active : boolean
  created_at: string
}

export interface reward_blacklist_entry_api {
  uuid      : string
  kind      : reward_blacklist_kind
  value     : string
  reason   ?: string | null
  expires_at?: string | null
  created_at: string
}

// !!! PUBLIC FLOW SHAPES (per controller/v3/rewards/v3.rewards_public.controller.ts) !!! \\

// - sensitive policy fields kept inside the encrypted envelope. bypassers probing /bootstrap     - \\
// - used to read these flags directly; now they're AES-GCM-encrypted with a key derived from a    - \\
// - hardcoded pepper (see lib/bootstrap_crypto.ts). client decrypts on mount before mounting       - \\
// - the landing UI. raising the bar — not unbreakable, but enough to break drive-by bypassers.    - \\
// -                                                                                                - \\
// - reward_name + project_name are inside the blob too: bypassers were using them to fingerprint   - \\
// - which reward they're scripting against without a slug lookup. now they only get them after      - \\
// - decrypting, which requires reverse-engineering the pepper first.                                 - \\
export interface reward_bootstrap_secret {
  reward_name      : string
  project_name     : string
  total_checkpoints: number
  // - turnstile_sitekey no longer travels in the encrypted payload. /bootstrap requires a       - \\
  // - solved Turnstile token in the X-Aegis-Turnstile header, so the widget must mount BEFORE   - \\
  // - this fetch — chicken-and-egg solved by reading NEXT_PUBLIC_TURNSTILE_SITE_KEY client-side. - \\
  require_dc_oauth2     : boolean
  require_discord_server: boolean
  require_server_tag    : boolean
  discord_server_invite : string | null
  // - gated guild identity resolved at bootstrap (cached 5min via fetch_guild_info) so the join   - \\
  // - step shows the real server name + icon. null when no server gate or the Discord lookup fails. - \\
  discord_server_name    : string | null
  discord_server_icon_url: string | null
  fingerprinting        : boolean
  block_incognito       : boolean                                  // - client uses this to show the block modal proactively on mount - \\
  allow_extend          : boolean                                  // - reward.allow_extend → stacking on completion - \\
  reward_duration_s     : number                                   // - seconds added per successful claim — drives the +Nh action label - \\
  // - Discord identity from __aegis_rwd_dc_user cookie (null when not signed in). previously       - \\
  // - shipped plaintext outside the envelope; now folded INSIDE so a probe can't tell whether      - \\
  // - the visitor is signed in without first decrypting the blob.                                   - \\
  discord_user          : { id: string; username: string; avatar: string | null } | null
  // - session credentials for the wire-encryption layer on every subsequent reward call. both     - \\
  // - travel inside this AES-GCM-encrypted payload so they never appear on the wire in clear.     - \\
  // -   session_token   — opaque 64-char hex id; client echoes it as `st=` on every request.       - \\
  // -   session_key_b64 — base64url(32-byte AES-256 key); server stateless-derives the same value   - \\
  // -                     from HMAC(BOOTSTRAP_SECRET, 'rwd-v1:' + session_token). client keeps it   - \\
  // -                     in closure scope only.                                                     - \\
  session_token         : string
  session_key_b64       : string
}

export interface reward_bootstrap_response {
  // - single opaque field. server returns this as the inner data of an api ok_response. base64    - \\
  // - of (salt(16) || IV(12) || AES-GCM ciphertext+tag) — discord_user + policy + session creds   - \\
  // - are all inside. the wire has nothing readable on its surface.                                - \\
  d: string
}

/**
 * @description per-key entry returned by /api/v3/r/<slug>/my-keys. one row per active key
 *   the signed-in (or fingerprinted) visitor has earned from this reward.
 */
export interface reward_my_keys_entry {
  script_key: string
  expires_at: number                                          // - unix seconds; 0 = perpetual - \\
  issued_at : number                                          // - unix seconds (users.created_at) - \\
}

export interface reward_start_response {
  click_token: string
  step_url   : string
}

export interface reward_finish_response {
  script_key: string
  expires_at: number                                          // - unix seconds - \\
}

/**
 * @description response for POST /api/v3/r/<slug>/m — the landing's lightweight gate probe. reports
 *   per-requirement status from the cached check_guild_member / check_server_tag; `satisfied` is the
 *   combined verdict the client uses to clear the gate. transport/Discord failures surface as an
 *   err_response (DISCORD_SERVER_UNAVAILABLE) instead of a false negative.
 */
export interface reward_membership_response {
  satisfied: boolean                                          // - all active requirements met - \\
  member   : boolean                                          // - true when membership not required, else confirmed - \\
  tag_ok   : boolean                                          // - true when tag not required, else confirmed - \\
}
