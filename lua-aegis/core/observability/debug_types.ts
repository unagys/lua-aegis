// - shared types for the debug / activity observability layer. one event shape flows through        - \\
// - debug_event() → redis (SEMUA event) + discord DM (subset high-signal: error|warn). kept fully    - \\
// - dependency-free so any module can import the types without pulling redis / discord transport.      - \\

export type debug_severity = 'error' | 'warn' | 'notable'

export type debug_domain = 'adreward' | 'api' | 'dashboard' | 'auth' | 'system'

// - identity context. ALL fields optional + best-effort. secrets are NEVER raw: script_key is a       - \\
// - 12-char prefix, ip is a hash — same privacy posture as core/logger/audit.ts.                       - \\
export interface debug_identity {
  discord_id ?: string | null
  visitor_id ?: string | null
  user_id    ?: string | null
  reward_id  ?: string | null
  click_token?: string | null
  key_prefix ?: string | null
  ip_hash    ?: string | null
}

export interface debug_event_input {
  severity  : debug_severity
  domain    : debug_domain
  event     : string                          // - machine code, e.g. 'adreward.velocity_fail'        - \\
  message  ?: string                          // - human summary                                       - \\
  endpoint ?: string                          // - route / path                                        - \\
  code     ?: string                          // - error code (VELOCITY_FAIL) / HTTP status            - \\
  identity ?: debug_identity
  context  ?: Record<string, unknown>         // - extra: checkpoints, elapsed_s, had_oauth, probes…   - \\
}

export interface debug_record extends debug_event_input {
  ts        : number                          // - unix ms                                             - \\
  requestid : string                          // - uuid, correlates the redis entry with the DM file   - \\
}
