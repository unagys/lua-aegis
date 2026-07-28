import type { analytics_overview_response } from '@/models/idx/analytics.models'

// - account types and endpoint response - \\

export type account_plan = 'free' | 'starter' | 'pro' | 'pro_plus' | 'max'

export interface account_detail {
  uuid            : string
  email           : string
  reg_discord_id  : string
  plan            : account_plan
  reg_date_unix   : number
  expiry_date_unix: number
  server_region   : string
  account_id      : string
  // - monthly obfuscation quota usage. obf_count = consumed this UTC-month; obf_period = stored period - \\
  // - in 'YYYY-MM' format (null until first consume). dashboard computes remaining as                    - \\
  // -   period_matches_current_utc_month ? max(cap - obf_count, 0) : cap                                  - \\
  // - both fields nullable so a pre-quota account row (before migration 078) won't crash type guards.    - \\
  obf_count      ?: number | null
  obf_period     ?: string | null
  // - live usage counters for the other plan caps — fed from DAL on every /accounts/details fetch       - \\
  // - (not stored on the account row, computed at read-time). dashboard cards render "X of Y" by        - \\
  // - dividing these against PLAN_LIMITS[plan].{active_keys,scripts,projects}.                            - \\
  active_keys_count ?: number | null
  scripts_count     ?: number | null
  projects_count    ?: number | null
  // - per-owner secret for the /ads/postback/<token> URL. surfaced only from the rewards GET - \\
  // - endpoint; other account endpoints leave this unset and the dashboard ignores it.       - \\
  postback_token    ?: string | null
}

export interface account_project_script {
  uuid                : string
  name                : string
  version             : string
  freeforall          : boolean
  devconsoles         : boolean
  heartbeat           : boolean
  fastmode            : boolean
  script_enabled      : boolean
  // - hardened = per-session re-keyed inner core (obf_format 2); a dumped body is inert without a - \\
  // - live session. false = legacy blob (re-upload to harden).                                     - \\
  hardened            : boolean
  // - needs_update = weave live but script not fully protected: un-woven OR woven without the      - \\
  // - secure decoder delivery → re-obfuscate to close the gap.                                      - \\
  needs_update        : boolean
  last_edit_un        : number
  created_at_unx      : number
  auto_security_update: boolean
  // - live count of started + unexpired sessions for THIS script. populated by /accounts/details   - \\
  // - (same bulk session read as the project-level count, grouped by script_id). 0 = no live run.   - \\
  active_sessions     ?: number
}

export interface account_project_settings {
  instance_limit         : number
  rbx_account_limit      : number
  hwid_reset_cd          : number
  allow_hwid_reset       : boolean
  allow_hwid_cloned_keys : boolean
  allow_multiple_keys    : boolean
  hwidless               : boolean
  delete_expired_keys    : boolean
  exec_logs_wh           : string
  alert_logs_wh          : string
  on_deploy_logs_wh      : string
}

export interface account_project {
  uuid          : string
  name          : string
  desc          : string
  created_at_unx: number
  settings      : account_project_settings
  scripts       : account_project_script[]
  // - live count of started + unexpired sessions across all scripts in this project. populated by    - \\
  // - /accounts/details (cached 60s, so the chip can be up to 60s stale — acceptable for a live      - \\
  // - indicator, not a hard accounting number). undefined on responses that didn't compute it.        - \\
  active_sessions ?: number
}

export interface account_details_response {
  account  : account_detail
  projects : account_project[]
  analytics: analytics_overview_response
}
