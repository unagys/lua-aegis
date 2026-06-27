import { get_supabase }     from '@core/database/supabase'
import type { audit_entry } from '@core/logger/audit'

// - audit_logs DAL — persists the SECURITY-relevant subset of audit_log() events so crack / bypass    - \\
// - probing (auth.failure: envelope_sig / nonce_replay / binding_mismatch, plus anomaly.detected and   - \\
// - the ban events) is queryable instead of vanishing into stripped stdout. fire-and-forget like        - \\
// - activity_log_event — NEVER throws (audit persistence must not break an auth flow). the caller         - \\
// - (audit_log) gates WHICH events reach here so high-volume success events stay stdout-only.            - \\

/**
 * @description append a security audit event to audit_logs. fire-and-forget; never throws.
 * @param {audit_entry} entry - the audit record (timestamp already stamped by audit_log)
 * @returns {void}
 */
export function audit_log_insert(entry: audit_entry): void {

  try {
    const __sb  = get_supabase()

    // - supabase-js builders are lazy thenables — wrap in Promise.resolve().then() to fire the INSERT. - \\
    // - failures use console.error (survives prod removeConsole) so a broken audit sink is visible.     - \\
    const __ins = __sb.from('audit_logs').insert({
      event     : entry.event,
      user_id   : entry.user_id   ?? null,
      key_id    : entry.key_id    ?? null,
      script_id : entry.script_id ?? null,
      ip_hash   : entry.ip_hash   ?? null,
      hwid      : entry.hwid      ?? null,
      metadata  : entry.metadata  ?? null,
      created_at: entry.timestamp,
    })
    void Promise.resolve(__ins).then(res => {
      const { error } = res as { error: { message: string } | null }
      if (error) console.error('[ - AUDIT - ] insert failed:', error.message)
    })
  } catch (e) {
    console.error('[ - AUDIT - ] insert threw:', (e as Error).message)
  }

}
