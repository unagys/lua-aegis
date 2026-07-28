import type { script_status } from '@/models/idx/scripts.models'

// - project list and project users API types - \\

export interface project_script_item {
  id             : string
  project_id     : string
  name           : string
  status         : script_status
  version        : string
  updated_at     : string
  uuid           : string
  created_at     : string
  ffa_mode       : boolean
  dev_consoles   : boolean
  heartbeat      : boolean
  fast_mode      : boolean
  auto_sec_update: boolean
  // - hardened = per-session re-keyed delivery; a dumped body is inert without a live session.   - \\
  hardened       ?: boolean
  // - needs_update = weave live but script not fully protected: un-woven OR woven without the   - \\
  // - secure decoder delivery → re-obfuscate to close the gap.                                   - \\
  needs_update   ?: boolean
  project_uuid_raw: string
}

// - one row in the dashboard "Version History" list. display-safe projection of script_version_row - \\
// - (obf_build / weave internals are NOT surfaced to the client).                                   - \\
export interface script_version_item {
  id         : string
  version_seq: number
  size_bytes : number | null
  created_at : string
  is_current : boolean
}

export interface project_list_item {
  id              : string
  name            : string
  uuid            : string
  created_at      : string
  scripts         : project_script_item[]
  // - populated by /accounts/details (cached 60s); other project endpoints leave this unset and the   - \\
  // - UI treats undefined as 0. don't read this as a hard accounting number — it's a live indicator.    - \\
  active_sessions ?: number
}

// !!! PROJECT USERS !!! \\

// - simplified status set. matches the dashboard's keys page chip + the bot's Get Stats display:    -\\
// -    no_hwid   — no fingerprint bound yet (claim happened, never executed) OR /reset_hwid called.  -\\
// -    assigned  — fingerprint bound; user can execute on that HWID.                                  -\\
// -    expired   — key_expire passed.                                                                 -\\
// -    banned    — status='banned' OR ban_until in the future.                                         -\\
// -  legacy `active` collapses into `assigned`, `paused` into `no_hwid`.                              -\\
export type proj_user_status = 'no_hwid' | 'assigned' | 'expired' | 'banned' | 'frozen'

export interface proj_user_instance {
  i_uuid   : string
  place    : string
  script   : string
  exec_time: number
}

export interface proj_user_roblox_account {
  a_uuid     : string
  rbxusername: string
  rbxlastused: number
  rbxuserid  : number
}

export interface proj_user_entry {
  user_uuid           : string
  user_discord_id     : string
  user_dc_username    : string
  user_dc_av          : string | null
  // - true when the row was created via the ad-reward visitor flow (users.reward_id IS NOT NULL). - \\
  // - dashboard uses this to label rows without a Discord identity as "Ad Reward" instead of "—". - \\
  user_via_reward     : boolean
  user_key            : string
  user_whitelisted_at?: number | null  // - unix seconds, when the row was created (claim time) — optional for legacy fixtures - \\
  last_reset          : number | null
  total_resets        : number
  status              : proj_user_status
  key_expire          : number | null
  // - paused seconds left when status='frozen' (snapshot at freeze). null when not frozen / permanent. - \\
  frozen_remaining_s  : number | null
  total_exec          : number
  whitelist_note      : string
  banned              : boolean
  ban_reason          : string | null
  ban_expire          : number | null
  last_seen_at         : number | null
  last_executor        : string | null
  last_place_id        : string | null
  last_place_name      : string | null   // - resolved server-side from roblox_place_cache; null when unknown - \\
  total_roblox_accounts: number          // - distinct Roblox uids ever seen for this user across all sessions - \\
  instance             : proj_user_instance[]
  accounts             : proj_user_roblox_account[]
}

export interface proj_users_item {
  uuid     : string
  proj_name: string
  proj_desc: string
  prod_usrs: proj_user_entry[]
  total    : number          // - total users (before slice); equals prod_usrs.length when no `from` param - \\
}

export interface proj_users_response {
  proj: proj_users_item[]
}
