import { NextRequest, NextResponse } from 'next/server'
import * as middleware                from '@core/security/requestGuard'
import * as hash                      from '@core/crypto/hash'
import * as audit                     from '@core/logger/audit'
import * as session_store             from '@core/security/session_store'
import * as sessions_dal              from '@core/database/dal/sessions'
import * as projects_dal              from '@core/database/dal/projects'
import * as active_session_policy     from '@core/security/active_session_policy'
import * as active_session_terminal   from '@core/security/active_session_terminal'
import { derive_envelope_key }        from '@core/crypto/envelope'
import { mint_resume_token }          from '@core/security/resume_token'
import { check_rate_limit, rl_key_ip, rl_key_credential } from '@core/security/rateLimit'
import { __auth_uuid_re }             from '@/lib/constants'
import * as env                       from '@/lib/env'
import * as v9                        from './_v9_envelope'

// - GET /api/v9/auth/rt?s=<session_id>&t=<envelope> — mint a single-use resume token for the active   - \\
// - session. backs LGS_ExecOnRejoin: the loader calls this from inside a live session, stashes the     - \\
// - returned `rt` into queue_on_teleport, and presents it at /api/v9/auth/rs after the player rejoins. - \\
// - auth is the per-session envelope (HMAC keyed off session_id, AK1 keyed off the session user_key),  - \\
// - so ONLY the owner of the live session can mint. nothing here bumps a counter or mutates the session. - \\

// - resume endpoints ARE rate-limited (unlike /init|/heartbeat which stay open for NAT false-positive  - \\
// - reasons): a resume is rare + deliberate, so a tight cap costs legit users nothing while closing the - \\
// - v9 zero-rate-limit gap for this surface. per-IP + per-session buckets both must pass.               - \\
const __RT_RATE_WINDOW_MS = 60_000
const __RT_RATE_MAX_IP    = 20
const __RT_RATE_MAX_SID   = 10

const __nonce_ttl_rt_s = 5 * 60

interface v9_rt_body {
  h ?: string             // - deprecated compatibility field; ignored for authentication              - \\
}

/**
 * @description GET /api/v9/auth/rt — issue a single-use resume token bound to the caller's session.
 *   wire: ?s=<session_id>&t=<ak1+envelope({h?})>. validates the session is a started v9 session, the
 *   envelope HMAC (session-key derived) proves ownership, and the live device still matches the bound
 *   HWID. on success returns AK1+envelope-wrapped { rt }. any failure returns a plain rejection the
 *   loader treats as "skip arming" (LGS_ExecOnRejoin returns false).
 * @param {NextRequest} req
 * @returns {Promise<NextResponse>}
 */
export async function handle_v9_rt(req: NextRequest): Promise<NextResponse> {

  const ip   = middleware.get_client_ip(req)
  const hdrs: Record<string, string> = {}

  const session_id = req.nextUrl.searchParams.get('s')
  const t          = req.nextUrl.searchParams.get('t')

  const __sec     = env.session_secret()
  const __ip_hash = await hash.hash_ip(ip, __sec)

  const __opts_pre: v9.v9_parse_opts = { endpoint: 'v9.rt', scope: 'rt', envelope_key: '', nonce_ttl_s: 0, rate_hdrs: hdrs, extra: { session_id: session_id ?? undefined } }
  if (!t || !session_id)                return v9.v9_unauthorized('schema', __opts_pre, __ip_hash, { missing: !t ? 't' : 's' })
  if (!__auth_uuid_re.test(session_id)) return v9.v9_unauthorized('schema', __opts_pre, __ip_hash, { reason: 'session_id_format' })
  const __policy_mode = active_session_policy.get_active_session_policy_mode()

  // - rate-limit BEFORE the DB hit: per-IP + per-session. either bucket over → 429. - \\
  const __rl_ip  = check_rate_limit(rl_key_ip('v9.rt', ip),                  __RT_RATE_WINDOW_MS, __RT_RATE_MAX_IP)
  const __rl_sid = check_rate_limit(rl_key_credential('v9.rt', session_id),  __RT_RATE_WINDOW_MS, __RT_RATE_MAX_SID)
  if (!__rl_ip.allowed || !__rl_sid.allowed) {
    audit.audit_auth_failure({ reason: 'rate_limit_key', endpoint: 'v9.rt', ip_hash: __ip_hash, metadata: { stage: 'rate_limit' } })
    return v9.v9_rate_limited(hdrs)
  }

  let session: Awaited<ReturnType<typeof session_store.session_get>>
  try {
    session = __policy_mode === 'on'
      ? await session_store.session_get_for_policy_admission(session_id)
      : await session_store.session_get(session_id)
  } catch {
    return v9.v9_retryable()
  }
  if (!session)                            return v9.v9_unauthorized('session_not_found', __opts_pre, __ip_hash, { session_id })
  if (session.protocol_version === 'v8')   return v9.v9_unauthorized('session_not_found', __opts_pre, __ip_hash, { session_id, reason: 'wrong_protocol' })
  if (!session.started)                    return v9.v9_unauthorized('session_not_found', __opts_pre, __ip_hash, { session_id, reason: 'not_started' })

  const __bs_secret  = env.req_secret_strict('BOOTSTRAP_SECRET', 'lua-aegis-dev-bootstrap')
  const envelope_key = derive_envelope_key(__bs_secret, session_id, 'session')

  const opts: v9.v9_parse_opts = {
    endpoint    : 'v9.rt',
    scope       : 'rt',
    envelope_key,
    nonce_ttl_s : __nonce_ttl_rt_s,
    rate_hdrs   : hdrs,
    extra       : { session_id },
  }

  // - envelope proves possession of the session key (AK1 = session.key) + the per-session envelope key. - \\
  // - a forged sig here is NOT escalated to a ban: this is a benign mint endpoint, fail closed (401).    - \\
  const parsed = await v9.parse_v9_request<v9_rt_body>(req, session.key, t, opts)
  if (!parsed.ok) return parsed.response
  const { ip_hash } = parsed

  // - re-check the live allowlisted executor fingerprint against the session binding. - \\
  const fp = middleware.get_executor_fingerprint(req)
  if (!fp) return v9.v9_unauthorized('hwid_mismatch', opts, ip_hash, { session_id, reason: 'no_fingerprint_header' })
  const client_hwid = await hash.hash_hwid(fp.fingerprint, __sec)

  if (session.project_id) {
    const __bind = await sessions_dal.session_check_binding(session_id, session.project_id, { ip_hash, hwid_hash: client_hwid }).catch(() => 'not_found' as const)
    if (__bind === 'mismatch') return v9.v9_unauthorized('binding_mismatch', opts, ip_hash, { session_id, reason: 'rt_hwid_mismatch' })
    if (__bind === 'unbound' || __bind === 'not_found') return v9.v9_unauthorized('binding_unbound', opts, ip_hash, { session_id })
  }

  if (__policy_mode === 'on') {
    if (!session.project_id) return v9.v9_retryable()
    const __policy = await active_session_policy.check_active_session_policy(
      session_id,
      session.project_id,
    )
    if (__policy.decision === 'unavailable') return v9.v9_retryable()
    if (__policy.decision === 'terminal') {
      const __response = v9.seal_v9_response(
        { __status: __policy.outcome, __messages: [__policy.payload] },
        session.key,
        envelope_key,
        hdrs,
      )
      await active_session_terminal.dispatch_active_session_terminal({
        project_id: session.project_id,
        policy    : __policy,
        targets   : { session_ids: [session_id], exact_count: 1, overflow: false },
      }).catch(() => null)
      return __response
    }
  }

  if (__policy_mode !== 'on') {
    const __script = await projects_dal.script_by_id(session.script_uuid).catch(() => null)
    if (!__script || __script.status !== 'active') {
      return v9.v9_user_kick('key_invalid', opts, ip_hash,
        'Script Disabled',
        { session_id, script_uuid: session.script_uuid, reason: 'script_inactive' })
    }
  }

  const rt = await mint_resume_token(session_id)
  if (!rt) return v9.v9_unauthorized('session_not_found', opts, ip_hash, { session_id, reason: 'resume_unavailable' }, 'resume_unavailable')

  return v9.seal_v9_response({ rt }, session.key, envelope_key, hdrs)

}
