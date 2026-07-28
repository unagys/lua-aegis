// - licensing key types - \\

export type key_status = 'active' | 'expired' | 'banned' | 'paused' | 'frozen'

export interface license_key {
  id         : string
  key        : string
  label      : string
  project_id : string
  status     : key_status
  hwid       : string | null
  hwid_limit : number
  expires_at : string | null
  executions : number
  created_by : string
  created_at : string
  updated_at : string
}

export interface hwid_entry {
  id         : string
  hwid       : string
  linked_key : string
  label      : string
  status     : 'active' | 'banned'
  fingerprint: string | null
  ip_hash    : string | null
  banned_at ?: string
  last_seen  : string
  created_at : string
}

export interface log_entry {
  id        : string
  timestamp : string
  key_label : string
  key_masked: string
  action    : log_action
  hwid      : string | null
  region    : string
  ip_hash   : string | null
  script_id?: string
}

export type log_action =
  | 'executed'
  | 'key_created'
  | 'hwid_reset'
  | 'hwid_banned'
  | 'key_banned'
  | 'key_expired'
