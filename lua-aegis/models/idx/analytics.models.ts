// - analytics and shared chart stat types - \\

export interface analytics_stats {
  t_exc                      : number
  t_user                     : number
  t_execution_today          : number
  t_cracker_banned           : number
  // - "yesterday" snapshots: counts as of last local midnight, used for day-over-day trend - \\
  t_user_yesterday           : number
  t_cracker_banned_yesterday : number
}

export interface exec_chart_point {
  t_unix : number
  desktop: number
  mobile : number
}

export interface script_chart_point {
  t_unix: number
  [key: string]: number
}

export interface top_executor_entry {
  executor: string
  c       : string
  total   : number
}

export interface exec_daily_point {
  date   : string
  total  : number
  unique : number
  ts    ?: number  // unix timestamp — only set for hourly points, used for local-tz formatting
}

export interface top_game_entry {
  name : string
  count: number
  pid  : number
}

// - shared chart stat types (used by both analytics and rewards) - \\

export interface reward_region_stat {
  region: string
  count : number
}

export interface reward_pie_stat {
  name : string
  value: number
}

export interface server_status_entry {
  region  : string
  load_pct: number
  req_s   : number
  active  : number
  status  : 'online' | 'degraded' | 'offline'
}

export interface analytics_overview_response {
  stats              : analytics_stats
  execution_chart    : exec_chart_point[]
  script_chart       : script_chart_point[]
  top_executors      : Record<string, top_executor_entry[]>
  daily_chart        : exec_daily_point[]
  platform_pie       : reward_pie_stat[]
  executor_pie       : reward_pie_stat[]
  top_region         : reward_region_stat[]
  top_games          : top_game_entry[]
  server_status     ?: server_status_entry[]
  hourly_exec_chart  : exec_chart_point[]
  hourly_script_chart: script_chart_point[]
  hourly_daily_chart : exec_daily_point[]
}

export interface execution_event {
  id        : string
  script_id : string
  key_id    : string
  hwid      : string
  region    : string
  ip_hash   : string
  user_agent: string
  timestamp : string
}

export interface analytics_summary {
  total_executions  : number
  unique_users      : number
  executions_today  : number
  banned_hwids      : number
  top_scripts       : { name: string; count: number }[]
  top_executors     : { label: string; count: number }[]
  executions_by_hour: { hour: string; count: number }[]
}

// !!! PER-SCRIPT ANALYTICS (script detail modal) !!! \\

// - a two-point summary of one measured distribution. null-able at the parent level: fewer than two - \\
// - samples produce no percentiles at all rather than a misleading single-sample "p50".              - \\
export interface script_perf_percentiles {
  p50: number
  p95: number
}

export interface script_perf_fps {
  avg: number
  min: number
}

export interface script_perf_executor_row {
  executor       : string
  samples        : number
  script_p50     : number | null
  fps_before_avg : number | null
  fps_after_avg  : number | null
}

// - script_s = the customer script's own startup (end-to-end minus the loader window). fps_before /   - \\
// - fps_after bracket the script's execution, so fps_delta_pct is its measured FPS cost. every field  - \\
// - is null until at least two samples exist.                                                         - \\
// - NOTE: loader-side timings and per-phase breakdowns are Lua Aegis internals and deliberately never - \\
// - leave the server — they are used only to derive script_s.                                          - \\
export interface script_perf_block {
  samples      : number
  script_s     : script_perf_percentiles | null
  fps_before   : script_perf_fps | null
  fps_after    : script_perf_fps | null
  fps_delta_pct: number | null
  by_executor  : script_perf_executor_row[]
}

export interface script_fail_row {
  code     : string
  label    : string
  hint     : string
  count    : number
  share_pct: number
}

// !!! ACTIVE ACCOUNTS !!! \\

// - one LIVE run: a session that is started and unexpired right now. the table lists only these, so a - \\
// - row disappearing means that player actually stopped playing.                                       - \\
export interface script_account_row {
  session_id      : string
  user_id         : string | null
  discord_id      : string | null
  discord_username: string | null
  discord_avatar  : string | null   // - Discord CDN url captured at whitelist time - \\
  roblox_uid      : string | null
  roblox_username : string | null
  // - Roblox display name when it differs from the username; null when the account never set one. - \\
  roblox_display   : string | null
  roblox_avatar   : string | null   // - Roblox headshot url, resolved through the cached proxy - \\
  executor        : string | null
  started_at      : number | null   // - unix seconds; drives the uptime column - \\
}

// - live_instances is the true number of running sessions; `rows` may be capped, in which case - \\
// - `truncated` is set and the card says so.                                                    - \\
export interface script_accounts_block {
  live_instances: number
  rows          : script_account_row[]
  truncated     : boolean
}

// !!! TOP KICK MESSAGES (per script) !!! \\

// - one distinct kick the script itself issued, ranked by how many players it hit. deliberately NOT - \\
// - Lua Aegis's own auth kicks (key expired, device mismatch, tamper, …): the owner wants the kicks   - \\
// - their game produced. `place_*` is the Roblox experience the kick came from.                        - \\
export interface script_kick_message_row {
  place_id  : number | null           // - Roblox PlaceId the kick came from; null when unknown - \\
  place_name: string                  // - resolved place name, or a neutral fallback - \\
  place_icon: string | null           // - place thumbnail / game icon url - \\
  message   : string                  // - the kick text players saw, verbatim - \\
  error_code: string | null           // - Roblox client error code (e.g. 267 / 268 / 277), if any - \\
  kicked_by : 'client' | 'server'     // - where the kick originated - \\
  total     : number                  // - how many kicks matched in the window - \\
}

// - rows is the top messages by count (desc), capped; `truncated` says more distinct messages existed. - \\
export interface script_kicks_block {
  rows     : script_kick_message_row[]
  truncated: boolean
}

// - one day of the trend chart: successful runs plus a count per failure code. `failures` only carries - \\
// - the codes listed in script_analytics_response.fail_series, so the chart has a stable line set.      - \\
export interface script_daily_point {
  date    : string                    // - ISO date 'YYYY-MM-DD' (WIB day) - \\
  success : number
  failures: Record<string, number>
}

// - the failure codes plotted as their own line, biggest first, with their owner-facing label. - \\
export interface script_fail_series {
  code : string
  label: string
}

export interface script_analytics_totals {
  // - today = the current WIB day from the per-script Redis counters (the same day boundary the loader - \\
  // - telemetry uses). the modal's Overview tab keeps the rolling-24h figure from /stats.              - \\
  executions_today  : number
  executions_range  : number
  active_sessions   : number
  unique_users_range: number
  ok_range          : number
  fail_range        : number
  success_rate_pct  : number | null   // - null when nothing was attempted in the window - \\
}

export interface script_analytics_response {
  range_days: number
  totals    : script_analytics_totals
  daily     : script_daily_point[]
  fail_series: script_fail_series[]
  fail_codes: script_fail_row[]
  perf      : script_perf_block
  executors : { name: string; count: number }[]
  accounts  : script_accounts_block
  kicks     : script_kicks_block
}
