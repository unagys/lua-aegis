import { get_supabase }  from '@core/database/supabase'
import * as sessions_dal from '@core/database/dal/sessions'
import { session_cache_invalidate,
         session_cache_revoke }     from '@core/cache/session_cache'

export type active_session_policy_mode = 'off' | 'shadow' | 'on'

export type active_session_terminal_reason =
  | 'session_missing'
  | 'session_scope_mismatch'
  | 'session_protocol_invalid'
  | 'session_not_started'
  | 'session_auth_kind_invalid'
  | 'session_expired'
  | 'scheduled_shutdown'
  | 'user_banned'
  | 'user_frozen'
  | 'user_expired'
  | 'user_missing'
  | 'user_scope_mismatch'
  | 'script_inactive'

export type active_session_client_outcome =
  | 'expired'
  | 'key_banned'
  | 'key_invalid'
  | 'key_expired'
  | 'script_inactive'

export type active_session_administrative_terminal_reason =
  | 'user_banned'
  | 'user_frozen'
  | 'user_expired'
  | 'user_missing'
  | 'script_inactive'

export type active_session_policy_result =
  | { decision: 'allow'; expires_at: number }
  | {
      decision: 'terminal'
      reason  : active_session_terminal_reason
      outcome : active_session_client_outcome
      payload : string
    }
  | { decision: 'unavailable' }

type active_session_policy_row = {
  decision         : unknown
  terminal_reason  : unknown
  client_outcome   : unknown
  expires_at       : unknown
  kick_key         : unknown
  kick_title       : unknown
  kick_description : unknown
}

const __policy_fields = [
  'decision',
  'terminal_reason',
  'client_outcome',
  'expires_at',
  'kick_key',
  'kick_title',
  'kick_description',
] as const

const __terminal_outcomes: Record<active_session_terminal_reason, active_session_client_outcome> = {
  session_missing          : 'expired',
  session_scope_mismatch   : 'expired',
  session_protocol_invalid : 'expired',
  session_not_started      : 'expired',
  session_auth_kind_invalid: 'expired',
  session_expired          : 'expired',
  scheduled_shutdown       : 'expired',
  user_banned              : 'key_banned',
  user_frozen              : 'key_invalid',
  user_expired             : 'key_expired',
  user_missing             : 'key_invalid',
  user_scope_mismatch      : 'key_invalid',
  script_inactive          : 'script_inactive',
}

function __optional_bounded_text(value: unknown, limit: number): { valid: boolean; value: string | null } {

  if (value == null) return { valid: true, value: null }
  if (typeof value !== 'string' || value.length > limit) return { valid: false, value: null }
  return { valid: true, value: value.length > 0 ? value : null }

}

function __safe_expiry(value: unknown): number | null {

  const parsed = typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value
  return typeof parsed === 'number' && Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null

}

/**
 * @description Returns the guarded rollout mode; unknown values remain safely disabled.
 * @returns {active_session_policy_mode} Current rollout mode.
 */
export function get_active_session_policy_mode(): active_session_policy_mode {

  const configured = process.env.ACTIVE_SESSION_POLICY_REFRESH
  return configured === 'shadow' || configured === 'on' ? configured : 'off'

}

/**
 * @description Converts one database policy row into the fail-closed typed application contract.
 * @param {unknown} value Raw PostgREST RPC result row.
 * @returns {active_session_policy_result} Allow, verified terminal, or unavailable.
 */
export function map_active_session_policy_row(value: unknown): active_session_policy_result {

  if (!value || typeof value !== 'object' || Array.isArray(value)) return { decision: 'unavailable' }
  if (Object.keys(value).length !== __policy_fields.length
      || __policy_fields.some(field => !Object.prototype.hasOwnProperty.call(value, field))) {
    return { decision: 'unavailable' }
  }
  const row = value as active_session_policy_row

  if (row.decision === 'allow') {
    const expires_at = __safe_expiry(row.expires_at)
    if (expires_at == null
        || row.terminal_reason !== null
        || row.client_outcome !== null
        || row.kick_key !== null
        || row.kick_title !== null
        || row.kick_description !== null) {
      return { decision: 'unavailable' }
    }
    return { decision: 'allow', expires_at }
  }

  if (row.decision !== 'terminal'
      || typeof row.terminal_reason !== 'string'
      || typeof row.client_outcome !== 'string') {
    return { decision: 'unavailable' }
  }

  const expected_outcome = __terminal_outcomes[row.terminal_reason as active_session_terminal_reason]
  if (!expected_outcome || row.client_outcome !== expected_outcome || row.expires_at !== null) {
    return { decision: 'unavailable' }
  }

  const reason  = row.terminal_reason as active_session_terminal_reason
  const outcome = expected_outcome
  if (reason === 'scheduled_shutdown') {
    const kick_key         = __optional_bounded_text(row.kick_key, 64)
    const kick_title       = __optional_bounded_text(row.kick_title, 64)
    const kick_description = __optional_bounded_text(row.kick_description, 256)
    if (!kick_key.valid || !kick_title.valid || !kick_description.valid) {
      return { decision: 'unavailable' }
    }
    return {
      decision: 'terminal',
      reason,
      outcome,
      payload: kick_key.value
        ? JSON.stringify({ k: kick_key.value })
        : JSON.stringify({
            t: kick_title.value ?? 'Session Expired',
            d: kick_description.value ?? 'Your session was ended by the script owner.',
          }),
    }
  }

  if (row.kick_key !== null || row.kick_title !== null || row.kick_description !== null) {
    return { decision: 'unavailable' }
  }
  return {
    decision: 'terminal',
    reason,
    outcome,
    payload: JSON.stringify({ k: outcome }),
  }

}

/**
 * @description Builds the fixed terminal policy used after an authoritative administrative mutation.
 * @param {active_session_administrative_terminal_reason} reason Verified administrative reason.
 * @returns {Extract<active_session_policy_result, { decision: 'terminal' }>} Stable client policy.
 */
export function administrative_active_session_policy(

  reason: active_session_administrative_terminal_reason,

): Extract<active_session_policy_result, { decision: 'terminal' }> {

  const outcome = __terminal_outcomes[reason]
  return {
    decision: 'terminal',
    reason,
    outcome,
    payload : JSON.stringify({ k: outcome }),
  }

}

/**
 * @description Runs the authoritative PostgreSQL policy-and-renewal operation.
 * @param {string} session_id Exact authenticated session identity.
 * @param {string} project_id Expected tenant identity from the authenticated session.
 * @param {number} extend_s Requested lease extension in seconds.
 * @returns {Promise<active_session_policy_result>} Typed decision; RPC failures are unavailable.
 */
export async function refresh_active_session_policy(

  session_id: string,
  project_id: string,
  extend_s  : number,

): Promise<active_session_policy_result> {

  try {
    const { data, error } = await get_supabase().rpc('v9_refresh_active_session_policy', {
      p_session_id         : session_id,
      p_expected_project_id: project_id,
      p_extend_s           : extend_s,
    })
    if (error || !Array.isArray(data) || data.length !== 1) return { decision: 'unavailable' }
    const result = map_active_session_policy_row(data[0])
    if (result.decision === 'allow') await session_cache_invalidate(session_id)
    if (result.decision === 'terminal') void session_cache_revoke(session_id).catch(() => {})
    return result
  } catch {
    return { decision: 'unavailable' }
  }

}

/**
 * @description Runs the authoritative active-session policy without extending the lease.
 * @param {string} session_id Exact authenticated session identity.
 * @param {string} project_id Expected tenant identity from the authenticated session.
 * @returns {Promise<active_session_policy_result>} Typed decision; RPC failures are unavailable.
 */
export async function check_active_session_policy(

  session_id: string,
  project_id: string,

): Promise<active_session_policy_result> {

  try {
    const { data, error } = await get_supabase().rpc('v9_check_active_session_policy', {
      p_session_id         : session_id,
      p_expected_project_id: project_id,
    })
    if (error || !Array.isArray(data) || data.length !== 1) return { decision: 'unavailable' }
    return map_active_session_policy_row(data[0])
  } catch {
    return { decision: 'unavailable' }
  }

}

/**
 * @description Applies the one-time shadow marker without turning rollout failures into authority.
 * @param {string} session_id Exact authenticated session identity.
 * @param {string} project_id Expected tenant identity.
 * @returns {Promise<'ready' | 'ineligible' | 'unavailable'>} Marker rollout result.
 */
export async function stamp_shadow_session_authority(

  session_id: string,
  project_id: string,

): Promise<'ready' | 'ineligible' | 'unavailable'> {

  try {
    const kind = await sessions_dal.session_stamp_auth_kind(session_id, project_id)
    return kind ? 'ready' : 'ineligible'
  } catch {
    return 'unavailable'
  }

}
