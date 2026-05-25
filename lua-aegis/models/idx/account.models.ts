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
  // - per-owner secret for the /ads/postback/<token> URL. surfaced only from the rewards GET - \\
  // - endpoint; other account endpoints leave this unset and the dashboard ignores it.       - \\
  postback_token ?: string | null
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
  last_edit_un        : number
  created_at_unx      : number
  auto_security_update: boolean
}

export interface account_project_settings {
  instance_limit         : number
  rbx_account_limit      : number
  hwid_reset_cd          : number
  allow_hwid_reset       : boolean
  allow_hwid_cloned_keys : boolean
  hwidless               : boolean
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
}

export interface account_details_response {
  account  : account_detail
  projects : account_project[]
  analytics: analytics_overview_response
}
