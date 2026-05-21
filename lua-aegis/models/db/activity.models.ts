// - activity DB row interface — append-only log of successful executions (kind='exec' only) - \\
// - sessions, auth_init, auth_fail are NOT logged here; activity is the analytics source of truth - \\
// - HWID binding is recorded on the users row, never derived from activity rows - \\

export interface activity_row {
  id           : number
  kind         : 'exec'
  project_id  ?: string | null
  script_id   ?: string | null
  user_id     ?: string | null
  key_id      ?: string | null

  hwid_hash   ?: string | null
  ip_hash     ?: string | null
  place_id    ?: string | null
  executor    ?: string | null
  region      ?: string | null
  device      ?: string | null
  metadata    ?: Record<string, unknown> | null

  created_at   : string
}

// - shape used by activity_log_event() to record an exec event - \\
export interface activity_event_input {
  project_id  ?: string | null
  script_id   ?: string | null
  user_id     ?: string | null
  key_id      ?: string | null
  hwid_hash   ?: string | null
  ip_hash     ?: string | null
  place_id    ?: string | null
  executor    ?: string | null
  region      ?: string | null
  device      ?: string | null
  metadata    ?: Record<string, unknown> | null
}
