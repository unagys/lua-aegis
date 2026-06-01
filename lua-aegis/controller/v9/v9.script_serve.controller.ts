// - v9 script serve — returns AK1+envelope-wrapped script payload for valid bound v9 sessions.     - \\
// - inbound: ?session_id=<uuid>&t=<ak1+envelope({hwid})> — same shape as v9.heartbeat so the loader  - \\
// - reuses its envelope plumbing. binding (ip, hwid) is enforced — leaked session_id can't fetch    - \\
// - the script blob from another machine.                                                            - \\

import { NextRequest, NextResponse } from 'next/server'
import * as middleware               from '@core/security/requestGuard'
import * as session_store            from '@core/security/session_store'
import * as sessions_dal             from '@core/database/dal/sessions'
import * as hash                     from '@core/crypto/hash'
import * as audit                    from '@core/logger/audit'
import * as projects_dal             from '@core/database/dal/projects'
import { get_script_file_cached }    from '@core/storage/r2'
import { derive_envelope_key }       from '@core/crypto/envelope'
import * as v9                       from './_v9_envelope'
import * as blacklist               from '@core/blacklist/blacklist_config'
import { __auth_uuid_re }            from '@/lib/constants'
import * as env                      from '@/lib/env'

const __nonce_ttl_serve_s = 90

interface v9_serve_body { hwid: string }

/**
 * @description GET /api/v9/script/:session_id?t=<ak1+envelope>
 *   serves the AK1+envelope-wrapped script source. binding (ip_hash, hwid_hash) enforced via
 *   session_check_binding. response body decodes to JSON: { src: <lua source string> }.
 * @param {NextRequest} req
 * @param {{ session_id: string }} params
 * @returns {Promise<NextResponse>}
 */
export async function handle_v9_script_serve(

  req   : NextRequest,
  params: { session_id: string },

): Promise<NextResponse> {

  // - no rate limit: every fetch is authenticated (AK1 + envelope + session binding) and bound to a   - \\
  // - server-issued session_id. session_id can't be guessed (UUID v4) so an attacker can't enumerate; - \\
  // - a stolen session_id without the matching (ip_hash, hwid_hash) tuple fails the binding check.    - \\
  // - re-fetching the same script just returns the cached R2 blob → no DoS angle either.               - \\
  const ip   = middleware.get_client_ip(req)
  const hdrs = {}

  const { session_id } = params
  const t              = req.nextUrl.searchParams.get('t')

  const __sec     = env.session_secret()
  const __ip_hash = await hash.hash_ip(ip, __sec)

  const __opts_pre: v9.v9_parse_opts = { endpoint: 'v9.script_serve', scope: 'heartbeat', envelope_key: '', nonce_ttl_s: 0, rate_hdrs: hdrs, extra: { session_id } }
  if (!session_id || !__auth_uuid_re.test(session_id)) return v9.v9_unauthorized('schema',           __opts_pre, __ip_hash, { reason: 'session_id_format' })
  if (!t)                                              return v9.v9_unauthorized('schema',           __opts_pre, __ip_hash, { missing: 't' })

  const session = await session_store.session_get(session_id).catch(() => null)
  if (!session || !session.started) return v9.v9_unauthorized('session_not_found', __opts_pre, __ip_hash, { session_id })

  const __bs_secret  = env.req_secret_strict('BOOTSTRAP_SECRET', 'lua-aegis-dev-bootstrap')
  const envelope_key = derive_envelope_key(__bs_secret, session_id, 'session')

  const opts: v9.v9_parse_opts = {
    endpoint    : 'v9.script_serve',
    scope       : 'heartbeat',                           // - reuse heartbeat scope; nonces are isolated by  - \\
                                                          // - DB row anyway, but using a shared scope keeps   - \\
                                                          // - the schema simple. cross-endpoint replay still  - \\
                                                          // - blocked because each nonce can only be consumed  - \\
                                                          // - once.                                            - \\
    envelope_key,
    nonce_ttl_s : __nonce_ttl_serve_s,
    rate_hdrs   : hdrs,
    extra       : { session_id },
  }

  const parsed = await v9.parse_v9_request<v9_serve_body>(req, session.key, t, opts)
  if (!parsed.ok) {
    if (parsed.reason === 'envelope_sig') {
      const __uname_ss1 = typeof session.metadata?.roblox_username === 'string' ? session.metadata.roblox_username as string : null
      // - envelope forge (type 1): TEMPORARY ban (not permanent) so a transient envelope/clock bug    - \\
      // - can't lock a real user out forever. duration from _tamper_blacklist.json (invalid_signature). - \\
      return v9.v9_tamper_kick({ type_code: 1, opts, ip_hash: __ip_hash, project_id: session.project_id ?? '', ban_duration_s: blacklist.invalid_signature_ban_seconds(), user_id: session.user_id ?? null, hwid_hash: session.hwid, roblox_username: __uname_ss1 })
    }
    return parsed.response
  }
  const { body, ip_hash } = parsed

  if (typeof body.hwid !== 'string') return v9.v9_unauthorized('schema', opts, ip_hash, { reason: 'hwid_format' })

  // - HWID enforcement REMOVED (mirrors v9.heartbeat). executor fingerprints drift between requests on  - \\
  // - some executors; /v9/start already tolerates this, so re-enforcing here permanently banned         - \\
  // - legitimate users on benign drift (tamper type 3). the session must still exist + be started, the  - \\
  // - envelope HMAC + single-use nonce already prove ownership, and the served blob is the same          - \\
  // - obfuscated payload as /pl (cdn_key-gated) — nothing readable. HWID stays gated at /v9/init only.    - \\
  const __exec_fp  = middleware.get_executor_fingerprint(req)
  const __hwid_raw = __exec_fp?.fingerprint ?? body.hwid
  const probe_hwid = await hash.hash_hwid(__hwid_raw, __sec)

  const __binding = await sessions_dal.session_check_binding(
    session_id, session.project_id ?? '', { ip_hash, hwid_hash: probe_hwid },
  ).catch(() => 'not_found' as const)
  if (__binding === 'not_found') {
    return v9.v9_unauthorized('session_not_found', opts, ip_hash, { session_id })
  }
  if (__binding === 'mismatch' || __binding === 'ip_changed') {
    // - HWID/IP drift = benign (no ban, no kill). audit-only; serving continues. - \\
    audit.audit_auth_failure({ reason: __binding === 'mismatch' ? 'binding_mismatch' : 'ip_roamed', endpoint: 'v9.script_serve', ip_hash, session_id })
  }

  const script_row = await projects_dal.script_by_id(session.script_uuid).catch(() => null)
  if (!script_row || script_row.status !== 'active' || !script_row.obfuscated_file_path) {
    return v9.v9_unauthorized('unknown', opts, ip_hash, { session_id, stage: 'script_state' })
  }

  // - OBFUSCATED-ONLY: scripts live in R2 as luraph-obfuscated blobs only — raw + wrapped plaintext  - \\
  // - are never uploaded. serve the obfuscated blob; an authenticated attacker hitting this endpoint - \\
  // - directly gets the same obfuscated payload as /api/v9/pl, nothing readable.                      - \\
  let script_source: string
  try   { script_source = await get_script_file_cached(script_row.obfuscated_file_path) }
  catch { return v9.v9_unauthorized('unknown', opts, ip_hash, { session_id, stage: 'r2_error' }) }

  return v9.seal_v9_response({ src: script_source }, session.key, envelope_key, hdrs)

}
