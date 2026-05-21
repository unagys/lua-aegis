// - system endpoints (announcements + health/liveness) types - \\

export type announcement_kind  = 'expiry_warning' | 'expired_readonly' | 'maintenance' | 'general'
export type announcement_level = 'info' | 'warning' | 'danger'

export interface announcement_item {
  id        : string             // - stable id; per-account ones use a deterministic key so the UI can dismiss them - \\
  kind      : announcement_kind
  level     : announcement_level
  title     : string
  message   : string
  // - posix-time hints for time-bound notices (e.g. expiry_warning). null when not applicable. - \\
  expires_at: number | null
  // - read-only mode hint: when true the dashboard should disable mutating actions for this account. - \\
  read_only : boolean
}

export interface announcement_response {
  message: string
  list   : announcement_item[]
}
