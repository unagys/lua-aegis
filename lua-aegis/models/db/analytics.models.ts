// - analytics DB row interface — pre-aggregated overview stats, one row per project per day - \\

export interface analytics_row {
  project_id    : string
  day           : string                            // - ISO date 'YYYY-MM-DD' - \\
  exec_count    : number
  unique_users  : number
  ffa_count     : number
  by_script     : Record<string, number>            // - {script_uuid: count} - \\
  by_executor   : Record<string, number>            // - {executor_label: count} - \\
  by_region     : Record<string, number>            // - {iso_country: count} - \\
  by_place      : Record<string, number>            // - {place_id: count} - \\
  by_device     : Record<string, number>            // - {device_name: count} - \\
  updated_at    : string
}
