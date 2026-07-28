// - structured audit logger for security events - \\

import { audit_log_insert } from '@core/database/dal/audit_logs'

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
  | 'store.sale'           // - self-serve storefront: a paid webhook minted a key (stdout-only) - \\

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

// - SECURITY-relevant events persisted to the audit_logs table (durable + queryable). everything else - \\
// - stays stdout-only: cdn.preload.serve / script.execute / auth.login are high-volume and would blow  - \\
// - up Supabase writes + egress. this set is exactly the crack/bypass signal + the ban actions.        - \\
const __PERSIST_EVENTS: ReadonlySet<audit_event_type> = new Set<audit_event_type>([
  'auth.failure', 'anomaly.detected', 'key.ban', 'hwid.ban',
])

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

  // - log to stdout in every env. structured JSON for SIEM / log-aggregator ingest. NOTE: prod build  - \\
  // - strips console.log (removeConsole), so the audit_logs table below — not stdout — is the durable  - \\
  // - sink for the security subset.                                                                     - \\
  console.log(`[ - AUDIT - ] ${record.event}`, JSON.stringify(record))

  // - persist ONLY security-relevant events to audit_logs (fire-and-forget; never throws). gating here - \\
  // - keeps high-volume success events out of the DB (egress-safe) while making crack / bypass probing - \\
  // - (auth.failure: envelope_sig / nonce_replay / binding_mismatch) + ban actions queryable.           - \\
  if (__PERSIST_EVENTS.has(entry.event)) audit_log_insert(record)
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
  | 'key_frozen'          // - key resolved but frozen (paused by admin)                            - \\
  | 'hwid_mismatch'       // - bound hwid differs from inbound                                      - \\
  | 'rate_limit_key'      // - per-key bucket exhausted                                             - \\
  | 'rate_limit_script'   // - per-script bucket exhausted                                          - \\
  | 'schema'              // - request shape failed validation                                      - \\
  | 'outdated_loader'     // - loader version < __MIN_LOADER_VERSION                                 - \\
  | 'metrics_unavailable' // - transactional execution writer failed; response withheld             - \\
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
