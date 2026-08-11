import { NextRequest, NextResponse } from 'next/server'
import { createHash, createHmac, randomBytes } from 'node:crypto'
import * as middleware                from '@core/security/requestGuard'
import * as hash                      from '@core/crypto/hash'
import * as audit                     from '@core/logger/audit'
import * as session_store             from '@core/security/session_store'
import * as sessions_dal              from '@core/database/dal/sessions'
import * as projects_dal              from '@core/database/dal/projects'
import { derive_cdn_key,
         derive_ffa_cdn_key }         from '@core/crypto/derive_key'
import { derive_envelope_key,
         hmac_hex }                   from '@core/crypto/envelope'
import { _derive_cdn_marker }         from '@core/loader/wrap_script'
import { rekey_core, weave_field, is_cache_enabled, loader_delivery_block } from './_v9_rekey'
import { consume_resume_token }       from '@core/security/resume_token'
import { ws_upgrade_enabled }        from '@core/realtime/ws_capability'
import * as ws_registry               from '@core/realtime/ws_registry'
import * as active_session_policy     from '@core/security/active_session_policy'
import * as active_session_terminal   from '@core/security/active_session_terminal'
import { check_rate_limit, rl_key_ip, rl_key_credential } from '@core/security/rateLimit'
import { __auth_active_session_ttl_s } from '@/lib/constants'
import * as env                       from '@/lib/env'
import * as v9                        from './_v9_envelope'

// - GET /api/v9/auth/rs?t=<envelope>&k=<user_key> — resume an existing session after a teleport-rejoin. - \\
// - the fresh loader VM (post-queue_on_teleport) holds only the resume token `rt` + user_key, so this   - \\
// - re-attaches to the SAME session_id instead of minting a new one: no session_create, no exec-counter  - \\
// - bump, no session terminate. the envelope is keyed off the SHARED master key (the only one a fresh    - \\
// - VM has, same as /init) — auth strength comes from the single-use rt + the live-HWID binding check,   - \\
// - NOT the envelope key.                                                                                 - \\
// -                                                                                                       - \\
// - three outcomes (kebijakan final):                                                                     - \\
// -   • HWID matches the session binding → resume (return k/w/m/ek + reblob/weave).                        - \\
// -   • HWID MISMATCH (token presented from another device) → `! Undefined` (403) → loader KICKs.          - \\
// -   • rt stale / session gone / sd mismatch → `! Rf` → loader FALLS BACK to a fresh /init+/start.        - \\

const __RS_RATE_WINDOW_MS = 60_000
const __RS_RATE_MAX_IP    = 20
const __RS_RATE_MAX_RT    = 5

const __nonce_ttl_rs_s = 5 * 60

// - benign fallback sentinel. the loader treats ANY /rs error EXCEPT `! Undefined` as "fall back to a   - \\
// - fresh run", so this just has to be a clean non-'Undefined' token. `! Rf` keeps server logs legible.  - \\
const __FALLBACK_BODY = '! Rf'

function __fallback(hdrs: Record<string, string>): NextResponse {
  return new NextResponse(__FALLBACK_BODY, {
    status : 200,
    headers: { ...hdrs, ...v9.__NO_CACHE_HEADERS, 'Content-Type': 'text/plain; charset=utf-8' },
  })
}

// - /rs request body — same bsdata verifiers as /start (so cdn_key derivation matches the fresh loader's - \\
// - re-rendered bootstrap) PLUS the resume token + live HWID pin.                                          - \\
interface v9_rs_body {
  rt : string             // - 64-hex single-use resume token from /rt                                  - \\
  sd : number             // - bsdata seed (this run's freshly-rendered bootstrap)                       - \\
  va : number             // - verifier_a                                                                - \\
  vb : number             // - verifier_b                                                                - \\
  h ?: string             // - deprecated compatibility field; ignored for authentication                - \\
  tr?: boolean            // - client supports a raw authenticated reblob trailer                         - \\
}

/**
 * @description GET /api/v9/auth/rs — resume a session after a teleport-rejoin without minting a new one.
 *   wire: ?t=<ak1(master-envelope({rt,sd,va,vb,h?}))>&k=<user_key>. validates the resume token, re-checks
 *   the live device against the session binding, refreshes the TTL (NOT session_start — no counter bump),
 *   and returns AK1+master-envelope-wrapped { k, w, m, ek, sid, s?, si?, sh?, g?, gi? }, optionally
 *   moving `s` to a newline trailer when the client advertises support. HWID mismatch returns `! Undefined`.
 * @param {NextRequest} req
 * @returns {Promise<NextResponse>}
 */
export async function handle_v9_rs(req: NextRequest): Promise<NextResponse> {

  const ip   = middleware.get_client_ip(req)
  const hdrs: Record<string, string> = {}

  const t = req.nextUrl.searchParams.get('t')
  const k = req.nextUrl.searchParams.get('k')

  const __sec     = env.session_secret()
  const __ip_hash = await hash.hash_ip(ip, __sec)

  const __opts_pre: v9.v9_parse_opts = { endpoint: 'v9.rs', scope: 'resume', envelope_key: '', nonce_ttl_s: 0, rate_hdrs: hdrs }
  if (!t || !k) return v9.v9_unauthorized('schema', __opts_pre, __ip_hash, { missing: !t ? 't' : 'k' })

  // - per-IP rate-limit before the crypto work. per-rt limit applied once rt is parsed. - \\
  const __rl_ip = check_rate_limit(rl_key_ip('v9.rs', ip), __RS_RATE_WINDOW_MS, __RS_RATE_MAX_IP)
  if (!__rl_ip.allowed) {
    audit.audit_auth_failure({ reason: 'rate_limit_key', endpoint: 'v9.rs', ip_hash: __ip_hash, metadata: { stage: 'rate_limit_ip' } })
    return v9.v9_rate_limited(hdrs)
  }

  // - master envelope key: the ONLY key a fresh VM has (baked, same as /init). auth rests on rt, not this. - \\
  const __bs_secret  = env.req_secret_strict('BOOTSTRAP_SECRET', 'lua-aegis-dev-bootstrap')
  const envelope_key = createHmac('sha256', __bs_secret).update('bsdata-master-v1').digest('hex')

  const opts: v9.v9_parse_opts = {
    endpoint    : 'v9.rs',
    scope       : 'resume',
    envelope_key,
    nonce_ttl_s : __nonce_ttl_rs_s,
    rate_hdrs   : hdrs,
  }

  // - parse + verify envelope (AK1 = user_key, HMAC = master key). a forged sig is NOT escalated to a    - \\
  // - ban here (master key is shared + the real gate is rt) — fall back to a fresh run instead.           - \\
  const parsed = await v9.parse_v9_request<v9_rs_body>(req, k, t, opts)
  if (!parsed.ok) return __fallback(hdrs)
  const { body, ip_hash } = parsed

  if (typeof body.rt !== 'string' || !/^[0-9a-f]{64}$/.test(body.rt)) return __fallback(hdrs)

  // - per-rt rate-limit (brute brake on a guessed token). - \\
  const __rl_rt = check_rate_limit(rl_key_credential('v9.rs', body.rt), __RS_RATE_WINDOW_MS, __RS_RATE_MAX_RT)
  if (!__rl_rt.allowed) {
    audit.audit_auth_failure({ reason: 'rate_limit_key', endpoint: 'v9.rs', ip_hash, metadata: { stage: 'rate_limit_rt' } })
    return v9.v9_rate_limited(hdrs)
  }

  // - single-use consume. miss / expired / replay → fall back to a fresh run (NOT a kick). - \\
  const session_id = await consume_resume_token(body.rt)
  if (!session_id) return __fallback(hdrs)

  const __policy_mode = active_session_policy.get_active_session_policy_mode()
  let session: Awaited<ReturnType<typeof session_store.session_get>>
  try {
    session = __policy_mode === 'on'
      ? await session_store.session_get_for_policy_admission(session_id)
      : await session_store.session_get(session_id)
  } catch {
    return __fallback(hdrs)
  }
  if (!session)                          return __fallback(hdrs)
  if (session.protocol_version === 'v8') return __fallback(hdrs)
  if (!session.started)                  return __fallback(hdrs)
  if (session.key !== k)                 return __fallback(hdrs)

  const __opts: v9.v9_parse_opts = { ...opts, extra: { session_id } }

  // - bsdata verifier check: proves the (freshly re-rendered) bootstrap was server-signed. on mismatch   - \\
  // - we FALL BACK rather than ban — the fresh /init+/start path re-verifies and bans a genuine forge.    - \\
  const md5_hex    = createHash('md5').update(__bs_secret + (body.sd >>> 0)).digest('hex')
  const expected_a = (parseInt(md5_hex.slice(0,  8), 16)) >>> 0
  const expected_b = (parseInt(md5_hex.slice(8, 16), 16)) >>> 0
  if (expected_a !== (body.va >>> 0) || expected_b !== (body.vb >>> 0)) return __fallback(hdrs)

  // - resume requires the live allowlisted executor fingerprint. the replayable body.h pin is ignored. - \\
  const fp = middleware.get_executor_fingerprint(req)
  if (!fp) return __fallback(hdrs)
  const client_hwid = await hash.hash_hwid(fp.fingerprint, __sec)

  if (session.project_id) {
    const __bind = await sessions_dal.session_check_binding(session_id, session.project_id, { ip_hash, hwid_hash: client_hwid }).catch(() => 'not_found' as const)
    if (__bind === 'mismatch') {
      return v9.v9_user_kick('hwid_mismatch', __opts, ip_hash, 'Undefined',
        { session_id, reason: 'resume_hwid_mismatch', prev_hwid_hash: session.hwid, new_hwid_hash: client_hwid })
    }
    if (__bind === 'unbound' || __bind === 'not_found') return __fallback(hdrs)
  }

  if (__policy_mode === 'shadow' && session.project_id) {
    await active_session_policy.stamp_shadow_session_authority(session_id, session.project_id)
  }

  let __authoritative_expiry: number | null = null
  if (__policy_mode === 'on') {
    if (!session.project_id) return __fallback(hdrs)
    const __policy = await active_session_policy.refresh_active_session_policy(
      session_id,
      session.project_id,
      __auth_active_session_ttl_s,
    )
    if (__policy.decision === 'unavailable') return __fallback(hdrs)
    if (__policy.decision === 'terminal') {
      const __response = v9.seal_v9_response(
        { __status: __policy.outcome, __messages: [__policy.payload] },
        k,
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
    __authoritative_expiry = __policy.expires_at
  }

  let __script: Awaited<ReturnType<typeof projects_dal.script_by_id>>
  try {
    __script = await projects_dal.script_by_id(session.script_uuid)
  } catch {
    return __fallback(hdrs)
  }
  if (!__script || __script.status !== 'active') {
    if (__policy_mode === 'on') return __fallback(hdrs)
    return v9.v9_user_kick('key_invalid', __opts, ip_hash,
      'Script Disabled',
      { session_id, script_uuid: session.script_uuid, reason: 'script_inactive' })
  }

  // - extend the same active session after its script and binding have both passed. - \\
  const __refreshed = __authoritative_expiry == null
    ? await session_store.session_refresh(session_id, __auth_active_session_ttl_s, true)
    : { expires_at: __authoritative_expiry }
  if (!__refreshed) return __fallback(hdrs)
  const updated = { ...session, expires_at: __refreshed.expires_at }

  // - loader-version delivery gate (mirror /start, shared via loader_delivery_block → no drift): a    - \\
  // - stale loader resuming into a re-keyed / WOVEN script would get an undecodable reblob or a broken - \\
  // - arity-2 woven wrapper (the fresh VM calls it with 1 arg → the wrapper's arity gate false-kicks a - \\
  // - LEGIT session). kick OUTDATED so the loader falls back to a fresh /init+/start and self-heals.   - \\
  const { outdated: __lv_outdated, weave_only: __lv_weave_only } =
    loader_delivery_block(__script?.obf_format ?? 1, __script?.obf_weave ?? false, updated.metadata)
  if (__lv_outdated) {
    return v9.v9_user_kick('outdated_loader', __opts, ip_hash, 'OUTDATED_LOADER',
      { session_id, reason: __lv_weave_only ? 'weave_needs_new_loader' : 'format2_needs_new_loader' })
  }

  // - cdn_key MUST match /pl + /auth/start exactly (same is_cache_enabled): under default-on the blob - \\
  // - is fetched from /pl with a BUILD-STABLE key, so resume must hand back the SAME build-stable key  - \\
  // - or the teleport-rejoin decrypt fails. (resume skips the cache READ, but still decrypts a /pl blob.) - \\
  const cdn_key = (__script?.ffa_mode || is_cache_enabled())
    ? derive_ffa_cdn_key(updated.script_uuid, __bs_secret, __script?.obf_build ?? null)
    : derive_cdn_key(body.sd >>> 0, body.va >>> 0, body.vb >>> 0, __bs_secret)

  const __reblob   = await rekey_core(__script, session_id, updated.hwid, __bs_secret)
  const __weave_g  = weave_field(__script, session_id, updated.hwid, __bs_secret)
  const __ws_token = ws_upgrade_enabled() ? randomBytes(24).toString('base64url') : null
  const __marker   = _derive_cdn_marker(cdn_key, updated.script_uuid, __bs_secret)
  // - ek: the per-session envelope key, so the resumed loader can sign its heartbeats. derived (not a    - \\
  // - secret beyond the session) — delivered inside the AK1+envelope sealed body, never on the queue.    - \\
  const __ek = derive_envelope_key(__bs_secret, session_id, 'session')

  // - expose a rotated token only after persistence succeeds, then synchronize the live-owner digest. - \\
  let __delivered_ws_token: string | null = null
  if (__ws_token) {
    try {
      await session_store.session_set_metadata(session_id, updated.project_id, { ws_token: __ws_token })
      ws_registry.rotate_authenticated_token(session_id, __ws_token)
      __delivered_ws_token = __ws_token
    } catch { /* non-fatal — loader falls back to HTTP heartbeat */ }
  } else {
    try {
      await sessions_dal.session_clear_ws_token(session_id)
      ws_registry.revoke_authenticated_token(session_id)
    } catch { /* non-fatal — no WebSocket token is delivered */ }
  }

  audit.audit_log({
    event    : 'auth.whitelist_start',
    ip_hash,
    script_id: updated.script_uuid,
    hwid     : client_hwid,
    metadata : { result: 'ok_resume', protocol: 'v9', session_id, executions: updated.executions },
  })

  const __body: Record<string, unknown> = {
    k               : cdn_key,
    m               : __marker,
    ek              : __ek,
    sid             : session_id,
    __lease_until   : updated.expires_at,
    __lease_sequence: updated.expires_at,
  }
  if (__delivered_ws_token) __body.w = __delivered_ws_token
  const __use_trailer = Boolean(__reblob && body.tr === true && process.env.LUA_AEGIS_BODY_TRAILER === '1')
  if (__reblob && !__use_trailer) __body.s = __reblob
  if (__weave_g) {
    __body.g  = __weave_g
    __body.gi = hmac_hex(__ek, __weave_g)
  }
  if (__script?.obf_weave && __script?.weave_local_uw) __body.wpl = false

  if (__reblob && __use_trailer) {
    __body.si = hmac_hex(__ek, __reblob)
    __body.sh = createHash('sha256').update(__reblob).digest('hex')
    return v9.seal_v9_response_with_trailer(__body, __reblob, k, envelope_key, hdrs)
  }

  // - Master envelope key lets the fresh VM open inline responses without the prior session key. - \\
  return v9.seal_v9_response(__body, k, envelope_key, hdrs)

}
