// - structured audit logger for security events - \\

export type audit_event_type =
  | 'key.generate'
  | 'key.validate'
  | 'key.revoke'
  | 'key.ban'
  | 'hwid.bind'
  | 'hwid.ban'
  | 'hwid.reset'
  | 'script.upload'
  | 'script.execute'
  | 'script.delete'
  | 'auth.login'
  | 'auth.logout'
  | 'auth.whitelist_init'
  | 'auth.whitelist_start'
  | 'auth.failure'         // - v9: any auth-stage rejection (sig fail, replay, binding mismatch, key invalid) - \\
  | 'cdn.preload.serve'    // - v8/v9: successful /pl blob delivery (seed + script_uuid for replay-detection) - \\
  | 'anomaly.detected'
  | 'user.delete'
  | 'user.update'

export interface audit_entry {
  event     : audit_event_type
  user_id  ?: string
  key_id   ?: string
  script_id?: string
  ip_hash  ?: string
  hwid     ?: string
  metadata ?: Record<string, unknown>
  timestamp : string
}

/**
 * @description emit a structured audit log entry
 * @param {audit_entry} entry
 * @returns {void}
 */
export function audit_log(entry: Omit<audit_entry, 'timestamp'>): void {
  const record: audit_entry = {
    ...entry,
    timestamp: new Date().toISOString(),
  }

  // - log to stderr (NOT stdout) in every env. structured JSON so a SIEM / log aggregator can    - \\
  // - parse + index by event type. console.error because Next's `removeConsole: { exclude:      - \\
  // - ['error'] }` strips every console.log/info/warn/debug at build time in production —        - \\
  // - using console.log here means ZERO audit events ever reach the pm2 out log in prod, defeating - \\
  // - the entire purpose of an audit log. stderr flows into pm2's error log and stays parseable. - \\
  console.error(`[ - AUDIT - ] ${record.event}`, JSON.stringify(record))

  // - TODO: persist to audit_logs table via db_query (the in-DB sink is the next step; stdout     - \\
  // - alone is enough for SIEM ingest via the process's log driver).                                - \\
}

// !!! v9 AUTH FAILURE LOGGING !!! \\

// - reasons surfaced by v9 controllers. each maps to a 401 response carrying the generic            - \\
// - 'UNAUTHORIZED' code (clients see no detail) but the audit log preserves the real cause for ops. - \\
export type auth_failure_reason =
  | 'envelope_sig'        // - HMAC verification failed                                              - \\
  | 'envelope_stale'      // - timestamp outside tolerance                                          - \\
  | 'envelope_future'     // - timestamp ahead of clock                                             - \\
  | 'envelope_parse'      // - malformed envelope                                                   - \\
  | 'nonce_replay'        // - DB INSERT 23505 — nonce already consumed                             - \\
  | 'nonce_store_error'   // - DB write failed; fail-closed                                         - \\
  | 'binding_mismatch'    // - heartbeat HWID doesn't match /start binding (real tamper)             - \\
  | 'ip_roamed'           // - heartbeat IP changed but HWID same (benign network roaming)          - \\
  | 'binding_unbound'     // - v9 endpoint hit a session with no binding (post-migration anomaly)   - \\
  | 'session_expired'     // - session row TTL elapsed                                              - \\
  | 'session_not_found'   // - unknown session_id                                                   - \\
  | 'key_invalid'         // - key_resolver returned null                                           - \\
  | 'key_banned'          // - key resolved but status='banned'                                     - \\
  | 'key_expired'         // - key resolved but key_expire < now                                    - \\
  | 'hwid_mismatch'       // - bound hwid differs from inbound                                      - \\
  | 'rate_limit_key'      // - per-key bucket exhausted                                             - \\
  | 'rate_limit_script'   // - per-script bucket exhausted                                          - \\
  | 'schema'              // - request shape failed validation                                      - \\
  | 'outdated_loader'     // - loader version < __MIN_LOADER_VERSION                                 - \\
  | 'unknown'

/**
 * @description emit an auth.failure audit entry. always includes the wire-protocol stage so a
 *   downstream SIEM/dashboard can cluster failures by attack pattern (e.g. "5 envelope_sig
 *   failures from same ip in 30s" = bypass tool fingerprint).
 * @param {object} input
 * @returns {void}
 */
export function audit_auth_failure(input: {

  reason     : auth_failure_reason
  endpoint   : string                  // - 'v9.init' | 'v9.start' | 'v9.heartbeat' | etc           - \\
  ip_hash   ?: string
  key_prefix?: string                  // - first 12 chars of the offending key, never the full key - \\
  hwid_hash ?: string
  session_id?: string                  // - safe to log; not a credential                            - \\
  metadata  ?: Record<string, unknown>

}): void {

  audit_log({
    event   : 'auth.failure',
    ip_hash : input.ip_hash,
    metadata: {
      reason    : input.reason,
      endpoint  : input.endpoint,
      key_prefix: input.key_prefix,
      hwid_hash : input.hwid_hash,
      session_id: input.session_id,
      ...(input.metadata ?? {}),
    },
  })

}
