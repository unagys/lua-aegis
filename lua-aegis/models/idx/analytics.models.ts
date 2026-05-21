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
