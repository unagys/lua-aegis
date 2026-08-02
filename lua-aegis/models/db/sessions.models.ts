// - sessions DB row interface — ephemeral pre-auth + active session state, TTL-bounded - \\

export interface session_row {
  session_id    : string
  project_id   ?: string | null
  script_id    ?: string | null
  user_id      ?: string | null
  key_id       ?: string | null

  hwid_hash    ?: string | null
  ip_hash      ?: string | null
  place_id     ?: string | null
  metadata     ?: Record<string, unknown> | null

  // - v9 SESSION BINDING (migration 034). set at /v9/auth/start, immutable from /actions. v9        - \\
  // - sessions populate bound_* and leave the legacy hwid_hash / ip_hash columns null — readers     - \\
  // - that surface (hwid, ip) for display should prefer bound_* and fall back to the legacy fields. - \\
  // - v8 sessions populate the legacy columns and leave bound_* null. existing v8 rows are exempt   - \\
  // - from the heartbeat binding check.                                                              - \\
  bound_ip_hash   ?: string | null
  bound_hwid_hash ?: string | null
  bound_executor  ?: string | null

  started       : boolean
  executions    : number
  expires_at    : number   // - unix seconds - \\
  created_at    : string

  // - which auth protocol created this row. /v8 refuses 'v9' rows and vice versa to close - \\
  // - the cross-protocol downgrade (v9 envelope HMAC bypassed by activating via /v8/start). - \\
  // - legacy rows pre-migration 042 may be null; treat null as 'v8' (only path that existed). - \\
  protocol_version?: 'v8' | 'v9' | null
  auth_kind?: 'claimed' | 'ffa' | null
}
