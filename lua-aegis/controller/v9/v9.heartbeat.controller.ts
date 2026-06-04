import { NextRequest, NextResponse } from 'next/server'
import * as middleware               from '@core/security/requestGuard'
import * as hash                     from '@core/crypto/hash'
import * as audit                    from '@core/logger/audit'
import * as session_store            from '@core/security/session_store'
import * as sessions_dal             from '@core/database/dal/sessions'
import * as outbound                 from '@core/database/dal/outbound_messages'
import * as ws_registry              from '@core/realtime/ws_registry'
import * as exec_log                 from '@core/cache/exec_log'
import { derive_envelope_key }       from '@core/crypto/envelope'
import * as v9                       from './_v9_envelope'
import * as blacklist               from '@core/blacklist/blacklist_config'
import { __auth_uuid_re,
         __hb_extend_s }              from '@/lib/constants'
import * as env                      from '@/lib/env'

// - v9 nonce TTL for /heartbeat. tighter than init/start because heartbeat fires every ~20s — we    - \\
// - want the nonce table to stay tiny. 90s gives 4-5x the heartbeat interval to absorb network jitter. - \\
const __nonce_ttl_heartbeat_s = 90

// !!! v9 HEARTBEAT BODY SHAPE !!! \\

interface v9_heartbeat_body {
  // - the loader-side hwid hash (re-hashed by client from executor fingerprint). server compares       - \\
  // - against the bound_hwid_hash stamped at /v9/start. envelope HMAC alone proves session_id          - \\
  // - possession, but the binding check defeats session-token theft to a different machine.            - \\
  hwid : string
}

/**
 * @description GET /api/v9/heartbeat?session_id=<uuid> — v9 signed heartbeat.
 *   wire: ?session_id=<uuid>&t=<ak1+envelope({hwid})>
 *   verifies envelope, consumes nonce, checks (ip_hash, hwid_hash) tuple against the binding written
 *   at /v9/start. mismatch → force-expire session + 401 + audit. matches v8's scheduled-shutdown
 *   metadata.kick_at handling so /actions still works against v9 sessions.
 * @param {NextRequest} req
 * @returns {Promise<NextResponse>}
 */
export async function handle_v9_heartbeat(req: NextRequest): Promise<NextResponse> {

  // - no per-IP rate limit: heartbeat is fully authenticated (AK1 + envelope HMAC + single-use nonce). - \\
  // - legit traffic = 3/min per session but shared NAT (Roblox datacenter egress) means a single IP    - \\
  // - hosts many concurrent sessions, and a cap here just kicks real players. credential brute force    - \\
  // - is impossible — heartbeat needs a valid server-issued session_id + per-session envelope key.       - \\
  const ip      = middleware.get_client_ip(req)
  const hdrs    = {}

  const __qs        = req.nextUrl.searchParams
  const session_id  = __qs.get('session_id') ?? ''
  const t           = __qs.get('t')           ?? ''

  const __sec     = env.session_secret()
  const __ip_hash = await hash.hash_ip(ip, __sec)

  const __opts_pre: v9.v9_parse_opts = { endpoint: 'v9.heartbeat', scope: 'heartbeat', envelope_key: '', nonce_ttl_s: 0, rate_hdrs: hdrs, extra: { session_id } }
  if (!session_id || !__auth_uuid_re.test(session_id)) return v9.v9_unauthorized('schema',           __opts_pre, __ip_hash, { reason: 'session_id_format' })
  if (!t)                                              return v9.v9_unauthorized('schema',           __opts_pre, __ip_hash, { missing: 't' })

  // - load the session BEFORE envelope parse so we can fetch the user_key for AK1 decryption. - \\
  const __raw_session = await sessions_dal.session_get(session_id).catch(() => null)
  if (!__raw_session) return v9.v9_unauthorized('session_not_found', __opts_pre, __ip_hash, { session_id })

  const __session_meta = (__raw_session.metadata ?? {}) as Record<string, unknown>
  const __session_key  = typeof __session_meta.key === 'string' ? __session_meta.key : null
  if (!__session_key) return v9.v9_unauthorized('session_not_found', __opts_pre, __ip_hash, { session_id, reason: 'no_key_in_metadata' })

  const __bs_secret  = env.req_secret_strict('BOOTSTRAP_SECRET', 'lua-aegis-dev-bootstrap')
  const envelope_key = derive_envelope_key(__bs_secret, session_id, 'session')

  const opts: v9.v9_parse_opts = {
    endpoint    : 'v9.heartbeat',
    scope       : 'heartbeat',
    envelope_key,
    nonce_ttl_s : __nonce_ttl_heartbeat_s,
    rate_hdrs   : hdrs,
    extra       : { session_id },
  }

  const parsed = await v9.parse_v9_request<v9_heartbeat_body>(req, __session_key, t, opts)
  if (!parsed.ok) {
    if (parsed.reason === 'envelope_sig') {
      const __uname_hb1 = typeof __session_meta.roblox_username === 'string' ? __session_meta.roblox_username : null
      // - envelope forge (type 1): a wrong HMAC over a valid nonce can only come from an attacker, but - \\
      // - we ban TEMPORARILY (not permanently) so a transient envelope/clock bug can't lock a real     - \\
      // - user out forever. duration sourced from _tamper_blacklist.json (invalid_signature → tune     - \\
      // - there). nonce single-use + envelope HMAC remain the actual gate.                              - \\
      return v9.v9_tamper_kick({ type_code: 1, opts, ip_hash: __ip_hash, project_id: __raw_session.project_id ?? '', ban_duration_s: blacklist.invalid_signature_ban_seconds(), user_id: __raw_session.user_id ?? null, hwid_hash: __raw_session.hwid_hash ?? null, roblox_username: __uname_hb1 })
    }
    return parsed.response
  }
  const { body, ip_hash } = parsed

  // - M-6 fix: enforce exact shape on body.hwid. server canonical hash is sha256-hex (64 lowercase   - \\
  // - hex chars); FFA sessions can carry literal 'ffa' when raw hwid was '?'. anything else is a      - \\
  // - malformed/injected value → schema reject. previously length 4..256 accepted arbitrary strings,   - \\
  // - giving a stolen-credential attacker freedom to craft body.hwid matching the server's bound hash.  - \\
  if (typeof body.hwid !== 'string') {
    return v9.v9_unauthorized('schema', opts, ip_hash, { reason: 'hwid_format' })
  }
  const __is_ffa_hwid = body.hwid === 'ffa'
  const __is_hex64    = /^[0-9a-f]{64}$/.test(body.hwid)
  if (!__is_ffa_hwid && !__is_hex64) {
    return v9.v9_unauthorized('schema', opts, ip_hash, { reason: 'hwid_format' })
  }

  // - reconstruct the hwid hash to probe binding with. two paths because the loader's heartbeat body  - \\
  // - carries the SERVER'S CANONICAL HASH (init_response.__hwid), not the raw fingerprint — so:        - \\
  // -   header present  → hash(raw fingerprint) (mirrors /init + /start binding write)                  - \\
  // -   header missing  → body.hwid is already the canonical hash; compare directly without re-hashing  - \\
  // - the previous code unconditionally re-hashed body.hwid when the header was missing, producing       - \\
  // - hash(hash(original)) which NEVER matched the bound hash → forced every heartbeat into the          - \\
  // - tamper-3 path on executors that don't inject the fingerprint header on every GET.                   - \\
  const __exec_fp  = middleware.get_executor_fingerprint(req)
  const probe_hwid = __exec_fp
    ? await hash.hash_hwid(__exec_fp.fingerprint, __sec)
    : body.hwid

  // !!! BINDING (HWID enforcement REMOVED) !!! \\
  // - HWID re-check at heartbeat was removed. executor fingerprints drift between requests on some   - \\
  // - executors (Delta etc) — /v9/start already TOLERATES this and commits whatever it sees, so       - \\
  // - re-enforcing the bound HWID every ~20s permanently banned legitimate users (tamper type 3) on a - \\
  // - benign drift. the envelope HMAC + single-use nonce already prove session ownership; and when no  - \\
  // - fingerprint header is injected the heartbeat body.hwid is attacker-supplied anyway, so the check - \\
  // - added little real security while generating false-positive permanent bans. HWID is still gated   - \\
  // - at /v9/init (kick is recoverable via reset). here: never ban, never kill on HWID/IP drift.        - \\
  const __binding = await sessions_dal.session_check_binding(
    session_id,
    __raw_session.project_id ?? '',
    { ip_hash, hwid_hash: probe_hwid },
  ).catch(() => 'not_found' as const)

  if (__binding === 'not_found') {
    return v9.v9_unauthorized('session_not_found', opts, ip_hash, { session_id })
  }
  if (__binding === 'mismatch' || __binding === 'ip_changed') {
    // - HWID and/or IP drifted. both benign now: HWID drift = unstable executor fingerprint; IP drift = - \\
    // - mobile / DHCP / VPN roaming. audit-only, then refresh the bound IP so the same roam doesn't      - \\
    // - re-audit on every subsequent beat. bound HWID is intentionally left as-is (no longer enforced).  - \\
    audit.audit_auth_failure({ reason: __binding === 'mismatch' ? 'binding_mismatch' : 'ip_roamed', endpoint: 'v9.heartbeat', ip_hash, session_id })
    exec_log.record_loader_error({ endpoint: 'v9.heartbeat', reason: __binding === 'mismatch' ? 'binding_mismatch' : 'ip_roamed', ip_hash, session_id, new_hwid_hash: probe_hwid, detail: 'binding drift (audit-only, not enforced)' })
    await sessions_dal.session_update_bound_ip(session_id, __raw_session.project_id ?? '', ip_hash).catch(() => {})
  }
  if (__binding === 'unbound') {
    // - v9 endpoint hit a session that was created without bindings (shouldn't happen post-migration  - \\
    // - 034 + post-deploy of v9.start). audit + accept; if it persists we have a bug.                  - \\
    audit.audit_auth_failure({ reason: 'binding_unbound', endpoint: 'v9.heartbeat', ip_hash, session_id })
    exec_log.record_loader_error({ endpoint: 'v9.heartbeat', reason: 'binding_unbound', ip_hash, session_id, detail: 'session created without binding' })
  }

  // !!! SCHEDULED-KICK GATE (mirrors v8.heartbeat.controller.ts) !!! \\
  // - already-expired guard: force_expire (below) doesn't clear metadata.kick_at, so without this    - \\
  // - check every subsequent heartbeat would re-enter this branch, re-enqueue a kick toast row, and  - \\
  // - re-notify_shutdown — spamming script_outbound_messages until the loader stops polling.         - \\
  const __kick_at         = typeof __session_meta.kick_at === 'number' ? __session_meta.kick_at : null
  const __now             = Math.floor(Date.now() / 1000)
  const __already_expired = __raw_session.expires_at <= __now

  if (__kick_at != null && __kick_at <= __now && !__already_expired) {

    const __kick_key = typeof __session_meta.kick_key === 'string' ? __session_meta.kick_key : null
    let __payload: string
    if (__kick_key) {
      __payload = JSON.stringify({ k: __kick_key })
    } else {
      const __kick_title = typeof __session_meta.kick_title === 'string' ? __session_meta.kick_title : 'Session Expired'
      const __kick_desc  = typeof __session_meta.kick_desc  === 'string' ? __session_meta.kick_desc  : 'You have been shutdowned by the owner -- as a request'
      __payload = JSON.stringify({ t: __kick_title, d: __kick_desc })
    }

    try {
      await outbound.outbound_enqueue({
        session_id,
        project_id: __raw_session.project_id ?? null,
        user_id   : __raw_session.user_id    ?? null,
        payload   : __payload,
      })
    } catch { /* non-fatal */ }

    void ws_registry.notify_shutdown(session_id, __payload).catch(() => {})

    if (__raw_session.project_id) {
      await sessions_dal.session_force_expire(session_id, __raw_session.project_id).catch(() => {})
    }

  }

  // - refresh TTL via session_store (checks started=true) - \\
  const refreshed = await session_store.session_refresh(session_id, __hb_extend_s)

  if (!refreshed) {
    audit.audit_log({
      event   : 'auth.whitelist_init',                                // - reuse existing event tag for kick-on-401 path - \\
      ip_hash,
      metadata: { result: 'heartbeat_session_expired', protocol: 'v9', session_id },
    })
    // - drain any pending toasts so the loader sees the kick reason on its 401 - \\
    const __final_msgs = await outbound.outbound_drain_for_session(session_id).catch(() => [] as string[])
    return v9.seal_v9_response(
      { __status: 'expired', __messages: __final_msgs },
      __session_key,
      envelope_key,
      hdrs,
    )
  }

  const __messages = await outbound.outbound_drain_for_session(session_id)

  return v9.seal_v9_response({
    __status    : 'ok',
    __expires_at: refreshed.expires_at,
    __messages,
  }, __session_key, envelope_key, hdrs)

}
