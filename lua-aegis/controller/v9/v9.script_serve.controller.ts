// - v9 script serve — returns AK1+envelope-wrapped script payload for valid bound v9 sessions.     - \\
// - inbound: ?session_id=<uuid>&t=<ak1+envelope({hwid})> — same shape as v9.heartbeat so the loader  - \\
// - reuses its envelope plumbing. binding (ip, hwid) is enforced — leaked session_id can't fetch    - \\
// - the script blob from another machine.                                                            - \\

import { NextRequest, NextResponse } from 'next/server'
import * as rate_limit               from '@core/security/rateLimit'
import * as middleware               from '@core/security/requestGuard'
import * as session_store            from '@core/security/session_store'
import * as sessions_dal             from '@core/database/dal/sessions'
import * as hash                     from '@core/crypto/hash'
import * as projects_dal             from '@core/database/dal/projects'
import { get_script_file_cached }    from '@core/storage/r2'
import { derive_envelope_key }       from '@core/crypto/envelope'
import * as v9                       from './_v9_envelope'
import { __auth_uuid_re,
         __rl_execute,
         __rl_script_serve }         from '@/lib/constants'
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

  const ip   = middleware.get_client_ip(req)
  const rl   = rate_limit.check_rate_limit(rate_limit.rl_key_ip('v9_serve', ip), __rl_execute.window_ms, __rl_execute.max)
  const hdrs = rate_limit.rate_limit_headers(__rl_execute.max, rl.remaining, rl.reset_ms)

  if (!rl.allowed) return v9.v9_rate_limited(hdrs)

  const { session_id } = params
  const t              = req.nextUrl.searchParams.get('t')

  const __sec     = env.req_secret('SESSION_SECRET', 'dev-secret-change-me')
  const __ip_hash = await hash.hash_ip(ip, __sec)

  const __opts_pre: v9.v9_parse_opts = { endpoint: 'v9.script_serve', scope: 'heartbeat', envelope_key: '', nonce_ttl_s: 0, rate_hdrs: hdrs, extra: { session_id } }
  if (!session_id || !__auth_uuid_re.test(session_id)) return v9.v9_unauthorized('schema',           __opts_pre, __ip_hash, { reason: 'session_id_format' })
  if (!t)                                              return v9.v9_unauthorized('schema',           __opts_pre, __ip_hash, { missing: 't' })

  const session = await session_store.session_get(session_id).catch(() => null)
  if (!session || !session.started) return v9.v9_unauthorized('session_not_found', __opts_pre, __ip_hash, { session_id })

  // - per-script rate bucket: caps script_uuid enumeration that would otherwise thrash the R2 blob - \\
  // - cache via rotating IPs (per-IP bucket above is bypassable). bucket is keyed by the session's  - \\
  // - script_uuid so legitimate users sharing one script aggregate into the same bucket.             - \\
  const __scr_rl = rate_limit.check_rate_limit(rate_limit.rl_key_script('v9_serve', session.script_uuid), __rl_script_serve.window_ms, __rl_script_serve.max)
  if (!__scr_rl.allowed) return v9.v9_rate_limited(hdrs)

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
      return v9.v9_tamper_kick({ type_code: 1, opts, ip_hash: __ip_hash, project_id: session.project_id ?? '', ban_duration_s: null, user_id: session.user_id ?? null, hwid_hash: session.hwid, roblox_username: __uname_ss1 })
    }
    return parsed.response
  }
  const { body, ip_hash } = parsed

  if (typeof body.hwid !== 'string') return v9.v9_unauthorized('schema', opts, ip_hash, { reason: 'hwid_format' })

  const __exec_fp  = middleware.get_executor_fingerprint(req)
  const __hwid_raw = __exec_fp?.fingerprint ?? body.hwid
  const probe_hwid = await hash.hash_hwid(__hwid_raw, __sec)

  const __binding = await sessions_dal.session_check_binding(
    session_id, session.project_id ?? '', { ip_hash, hwid_hash: probe_hwid },
  ).catch(() => 'not_found' as const)
  if (__binding === 'mismatch') {
    const __uname_ss3 = typeof session.metadata?.roblox_username === 'string' ? session.metadata.roblox_username as string : null
    return v9.v9_tamper_kick({ type_code: 3, opts, ip_hash, project_id: session.project_id ?? '', ban_duration_s: null, user_id: session.user_id ?? null, hwid_hash: probe_hwid, roblox_username: __uname_ss3, meta: { session_id } })
  }
  if (__binding === 'not_found') {
    return v9.v9_unauthorized('session_not_found', opts, ip_hash, { session_id })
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
