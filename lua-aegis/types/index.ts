// - lua-aegis shared type definitions - \\

// !!! AUTH !!! \\

export interface session_payload {
  sub       : string   // - account UUID post-register, Discord ID pre-register - \\
  discord_id: string   // - always the Discord snowflake - \\
  username  : string
  role      : user_role
  iat       : number
  exp       : number
}

export type user_role = 'owner' | 'admin' | 'member'

// !!! LICENSING !!! \\

export type key_status = 'active' | 'expired' | 'banned' | 'paused'

export interface license_key {
  id          : string
  key         : string
  label       : string
  project_id  : string
  status      : key_status
  hwid        : string | null
  hwid_limit  : number
  expires_at  : string | null
  executions  : number
  created_by  : string
  created_at  : string
  updated_at  : string
}

export interface hwid_entry {
  id          : string
  hwid        : string
  linked_key  : string
  label       : string
  status      : 'active' | 'banned'
  fingerprint : string | null
  ip_hash     : string | null
  banned_at  ?: string
  last_seen   : string
  created_at  : string
}

export interface log_entry {
  id          : string
  timestamp   : string
  key_label   : string
  key_masked  : string
  action      : log_action
  hwid        : string | null
  region      : string
  ip_hash     : string | null
  script_id  ?: string
}

export type log_action =
  | 'executed'
  | 'key_created'
  | 'hwid_reset'
  | 'hwid_banned'
  | 'key_banned'
  | 'key_expired'

// !!! SCRIPTS !!! \\

export type script_status = 'active' | 'inactive' | 'draft'

export interface script_record {
  id              : string
  project_id      : string
  name            : string
  status          : script_status
  version         : string
  file_path       : string | null
  file_size_bytes : number | null
  checksum        : string | null
  ffa_mode        : boolean
  heartbeat       : boolean
  performance_mode: boolean
  fast_mode       : boolean
  updated_at      : string
  uuid            : string
  created_at      : string
}

export interface project_record {
  id         : string
  owner_id   : string
  name       : string
  uuid       : string
  created_at : string
  updated_at : string
}

// !!! ACCOUNT DETAILS ENDPOINT !!! \\

export type account_plan = 'free' | 'starter' | 'pro' | 'pro_plus' | 'max'

export interface account_detail {
  __uuid            : string
  __email           : string
  __reg_discord_id  : string
  __plan            : account_plan
  __reg_date_unix   : number
  __expiry_date_unix: number
  __server_region   : string
}

export interface account_project_script {
  __uuid                 : string
  __name                 : string
  __version              : string
  __freeforall           : boolean
  __devconsoles          : boolean
  __heartbeat            : boolean
  __fastmode             : boolean
  __script_enabled       : boolean
  __last_edit_un         : number
  __created_at_unx       : number
  __auto_security_update : boolean
}

export interface account_project_settings {
  __instance_limit          : number
  __rbx_account_limit       : number
  __hwid_reset_cd           : number
  __allow_hwid_reset        : boolean
  __allow_hwid_cloned_keys  : boolean
  __hwidless                : boolean
  __exec_logs_wh            : string
  __alert_logs_wh           : string
  __on_deploy_logs_wh       : string
}

export interface account_project {
  __uuid           : string
  __name           : string
  __desc           : string
  __created_at_unx : number
  __settings       : account_project_settings
  scripts          : account_project_script[]
}

export interface account_details_response {
  success    : boolean
  __account  : account_detail
  __projects : account_project[]
  __analytics: analytics_overview_response
}

// !!! PROJECT API RESPONSE TYPES !!! \\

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
  project_uuid_raw: string
}

export interface project_list_item {
  id        : string
  name      : string
  uuid      : string
  created_at: string
  scripts   : project_script_item[]
}

// !!! ANALYTICS API RESPONSE TYPES !!! \\

export interface analytics_stats {
  __t_exc                      : number
  __t_user                     : number
  __t_execution_today          : number
  __t_cracker_banned           : number
  __t_user_yesterday           : number
  __t_cracker_banned_yesterday : number
}

export interface exec_chart_point {
  __t_unix : number
  __desktop : number
  __mobile: number
}

export interface script_chart_point {
  __t_unix: number
  [key: string]: number
}

export interface top_executor_entry {
  __executor_____: string
  __c_____       : string
  __total_____   : number
}

export interface exec_daily_point {
  __date  : string
  __total : number
  __unique: number
}

export interface top_game_entry {
  __name : string
  __count: number
  __pid  : number
}

export interface analytics_overview_response {
  __stats                   : analytics_stats
  __execution_chart         : exec_chart_point[]
  __script_chart            : script_chart_point[]
  __top_executors___________: Record<string, top_executor_entry[]>
  __daily_chart             : exec_daily_point[]
  __platform_pie            : reward_pie_stat[]
  __executor_pie            : reward_pie_stat[]
  __top_region              : reward_region_stat[]
  __top_games               : top_game_entry[]
}

// !!! ANALYTICS !!! \\

export interface execution_event {
  id         : string
  script_id  : string
  key_id     : string
  hwid       : string
  region     : string
  ip_hash    : string
  user_agent : string
  timestamp  : string
}

export interface analytics_summary {
  total_executions   : number
  unique_users       : number
  executions_today   : number
  banned_hwids       : number
  top_scripts        : { name: string; count: number }[]
  top_executors      : { label: string; count: number }[]
  executions_by_hour : { hour: string; count: number }[]
}

// !!! PROJECT USERS API !!! \\

export type proj_user_status = 'active' | 'expired' | 'banned' | 'paused'

export interface proj_user_instance {
  ________i_____uuid: string
  ____place         : string
  ____script        : string
  ____exec_time     : number
}

export interface proj_user_roblox_account {
  ________a_____uuid: string
  ____rbxusername   : string
  ____rbxlastused   : number
  ____rbxuserid     : number
}

export interface proj_user_entry {
  __user_uuid        : string
  __user_discord_id  : string
  __user_dc_username : string
  __user_dc_av       : string | null
  __user_key         : string
  __last_reset     : number | null
  __total_resets   : number
  __status         : proj_user_status
  __key_expire     : number | null
  __total_exec     : number
  __whitelist_note : string
  __banned         : boolean
  __ban_reason     : string | null
  __ban_expire     : number | null
  __instance       : proj_user_instance[]
  __accounts       : proj_user_roblox_account[]
}

export interface proj_users_item {
  __uuid     : string
  __proj_name: string
  __proj_desc: string
  __prod_usrs: proj_user_entry[]
}

export interface proj_users_response {
  success: boolean
  __proj : proj_users_item[]
}

// !!! REWARDS API !!! \\

export type reward_provider = 'linkvertise' | 'lootdest' | 'lootlink' | 'workink' | 'other'

export interface reward_checkpoint_settings {
  __token_____  : string
  __anti_bypass : boolean
}

export interface reward_checkpoint_stats {
  __completed: number
  __canceled : number
  __avg_time : number
}

export interface reward_checkpoint {
  __uuid                : string
  __name                : string
  __finish_token_____   : string
  __url                 : string
  __provider            : reward_provider
  __settings            : reward_checkpoint_settings
  __stats               : reward_checkpoint_stats
}

export interface reward_settings {
  __reward_duration    : number
  __allow_extend       : boolean
  __max_keys           : number
  __max_hours          : number
  __allow_forget       : boolean
  __block_vpn          : boolean
  __block_incognito    : boolean
  __require_dc_oauth2  : boolean
  __fingerprinting     : boolean
  __blocked_browsers   : string[]
  __blocked_countries  : string[]
  __cooldown           : number
}

export interface reward_target_project {
  __uuid: string
  __name: string
}

export interface reward_item_api {
  __uuid               : string
  __name               : string
  __link               : string
  __active             : boolean
  __start_token_____   : string
  __settings           : reward_settings
  __target_project     : reward_target_project
  __checkpoints        : reward_checkpoint[]
}

export interface reward_chart_day {
  __date     : string
  __finished : number
  __canceled : number
}

export interface reward_region_stat {
  __region: string
  __count : number
}

export interface reward_pie_stat {
  __name : string
  __value: number
}

export interface reward_analytics {
  __registered_visitor : number
  __total_completed    : number
  __canceled           : number
  __blacklisted        : number
  __chart_activity     : reward_chart_day[]
  __top_region         : reward_region_stat[]
  __tab_type           : reward_pie_stat[]
  __vpn_status         : reward_pie_stat[]
  __top_browser        : reward_pie_stat[]
}

export interface rewards_response {
  success     : boolean
  __account   : account_detail
  __projects  : { __uuid: string; __name: string; __desc: string }[]
  __rewards   : reward_item_api[]
  __analytics : reward_analytics
}

// !!! WHITELIST AUTH API (v8) !!! \\

export type whitelist_status = 'ok' | 'key_invalid' | 'key_expired' | 'key_banned' | 'hwid_mismatch' | 'token_invalid' | 'script_invalid'

export interface whitelist_init_response {
  __status           : whitelist_status
  __session_token    : string    // - XOR-encoded pre-auth session ID (30s TTL) - \\
  __hwid             : string    // - hashed executor fingerprint - \\
  __key_label        : string
  __key_status       : key_status
  __key_expire       : number | null    // - unix seconds, null = never - \\
  __total_executions : number
  __script_name      : string
  __script_version   : string
  __expires_at       : number    // - session pre-auth TTL, unix seconds - \\
  __server_time      : number    // - authoritative unix timestamp from server - \\
  __discord_id       : string    // - Discord snowflake from users.discord_id, '' if not linked - \\
  __discord_username : string    // - Discord display name, 'Unknown' if not linked - \\
}

export interface whitelist_start_response {
  __status    : 'ok'
  __session_id: string   // - raw session UUID (for subsequent heartbeats) - \\
  __executions: number
  __expires_at: number
}

export interface heartbeat_response {
  __status    : 'ok'
  __expires_at: number   // - updated TTL after refresh - \\
}

// !!! API RESPONSE !!! \\

export interface api_response<T = unknown> {
  success             : boolean
  data               ?: T
  __error            ?: string
  ______code         ?: string
  _________requestid__: string
}

/**
 * @description build a successful API response with an auto-generated request ID
 * @param {T} data
 * @returns {api_response<T>}
 */
export function ok_response<T>(data: T): api_response<T> {
  return { success: true, data, _________requestid__: crypto.randomUUID() }
}

/**
 * @description build an error API response with an auto-generated request ID
 * @param {string} error
 * @param {string} [code] - HTTP status code or symbolic code string
 * @returns {api_response<never>}
 */
export function err_response(error: string, code?: string): api_response<never> {
  return { success: false, __error: error, ______code: code, _________requestid__: crypto.randomUUID() }
}
