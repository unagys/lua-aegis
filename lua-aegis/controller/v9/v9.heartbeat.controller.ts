import { NextRequest, NextResponse } from 'next/server'
import * as middleware               from '@core/security/requestGuard'
import * as hash                     from '@core/crypto/hash'
import * as audit                    from '@core/logger/audit'
import * as session_store            from '@core/security/session_store'
import * as sessions_dal             from '@core/database/dal/sessions'
import * as projects_dal             from '@core/database/dal/projects'
import * as outbound                 from '@core/database/dal/outbound_messages'
import * as ws_registry              from '@core/realtime/ws_registry'
import * as exec_log                 from '@core/cache/exec_log'
import * as active_session_policy    from '@core/security/active_session_policy'
import * as active_session_terminal  from '@core/security/active_session_terminal'
import { derive_envelope_key }       from '@core/crypto/envelope'
import { record_v9_debug_snapshot,
         type v9_debug_snapshot }    from './v9.dbg.controller'
import * as v9                       from './_v9_envelope'
import { __auth_uuid_re,
         __hb_extend_s }              from '@/lib/constants'
import * as env                      from '@/lib/env'

// - v9 nonce TTL for /heartbeat. tighter than init/start because heartbeat fires every ~20s — we    - \\
// - want the nonce table to stay tiny. 90s gives 4-5x the heartbeat interval to absorb network jitter. - \\
const __nonce_ttl_heartbeat_s = 90

// - most game kicks recorded from one beat. the loader batches kicks since the last beat; this caps a - \\
// - forged/looping client from writing an unbounded number in a single request.                       - \\
const __max_kicks_per_beat = 10

// !!! v9 HEARTBEAT BODY SHAPE !!! \\

interface v9_heartbeat_body {
  // - loader still sends its hwid hash, but the server no longer checks it here. kept on the wire   - \\
  // - for back-compat; HWID is gated only at /v9/init (recoverable via reset), not on every beat.   - \\
  hwid : string
  // - OPTIONAL: game kicks the SCRIPT issued (Player:Kick) since the last beat, batched onto this one. - \\
  // - short keys keep the envelope small — p=placeId n=placeName m=message c=errorCode b='c'|'s'.       - \\
  k   ?: Array<{ p?: number; n?: string; m?: string; c?: string; b?: string }>
  d   ?: v9_debug_snapshot
}

/**
 * @description GET /api/v9/heartbeat?session_id=<uuid> — v9 signed heartbeat.
 *   wire: ?session_id=<uuid>&t=<ak1+envelope({hwid})>
 *   verifies envelope + consumes single-use nonce (proves session ownership), then refreshes the
 *   session TTL and drains outbound toasts. does NOT check HWID/IP binding — users multi-instance +
 *   reset HWID legitimately, so drift is not tamper. mirrors v8 scheduled-shutdown metadata.kick_at
 *   handling so /actions still works against v9 sessions.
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
  const __policy_mode = active_session_policy.get_active_session_policy_mode()

  // - load the session BEFORE envelope parse so we can fetch the user_key for AK1 decryption.        - \\
  // - distinguish a THROW (PG/Redis blip — incl. the stampede when the Redis cache gets purged en     - \\
  // - masse on a restart) from a genuine null row. a throw means we can't tell if the session is      - \\
  // - alive, so return a 503 retryable (loader retries on its next beat) instead of mislabelling a     - \\
  // - transient infra failure as session_not_found and instant-kicking the user.                      - \\
  let __raw_session: Awaited<ReturnType<typeof sessions_dal.session_get>>
  try {
    __raw_session = __policy_mode === 'on'
      ? await sessions_dal.session_get_for_policy_admission(session_id)
      : await sessions_dal.session_get(session_id)
  } catch {
    return v9.v9_retryable()
  }
  // - null row = no stored session identity remains. surface the friendly expired code so the loader - \\
  // - friendly 'expired' code so the loader renders "Session Expired / re-execute" instead of the     - \\
  // - scary "Connection Lost" — re-executing recovers every variant (expired / unknown / corrupt).    - \\
  if (!__raw_session) return v9.v9_unauthorized('session_not_found', __opts_pre, __ip_hash, { session_id }, 'expired')

  const __session_meta = (__raw_session.metadata ?? {}) as Record<string, unknown>
  const __session_key  = typeof __session_meta.key === 'string' ? __session_meta.key : null
  if (!__session_key) return v9.v9_unauthorized('session_not_found', __opts_pre, __ip_hash, { session_id, reason: 'no_key_in_metadata' }, 'expired')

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
    // - envelope_sig no longer auto-bans. loader crypto varies across executors (native crypt.hmac) → - \\
    // - a legit device can emit a sig the server rejects → real users got the "Invalid signature" ban. - \\
    // - single-use nonce + HMAC stay the real gate; this falls through to the audited 401 (parse logged). - \\
    return parsed.response
  }
  const { ip_hash } = parsed

  // - ingest game kicks piggybacked on this beat (the SCRIPT's own Player:Kick, not a Lua Aegis auth   - \\
  // - kick). fire-and-forget + fully sanitised in record_game_kick, so a forged entry can never affect - \\
  // - the beat. bounded per beat; place id falls back to the session's tracked place when absent.       - \\
  // - daily debug is already authenticated by this heartbeat. persist it off the response path so - \
  // - diagnostics cannot delay liveness or create a separate executor network operation.            - \
  if (parsed.body.d && typeof parsed.body.d === 'object') {
    void record_v9_debug_snapshot(session_id, __raw_session, parsed.body.d).catch(() => {})
  }

  if (__raw_session.script_id && __auth_uuid_re.test(__raw_session.script_id) && Array.isArray(parsed.body.k)) {
    // - session place_id is stored as a string; accept either shape for the fallback. - \\
    const __pm = __session_meta.place_id
    const __place_fallback = typeof __pm === 'number'
      ? __pm
      : (typeof __pm === 'string' && /^\d+$/.test(__pm) ? Number(__pm) : null)
    for (const __k of parsed.body.k.slice(0, __max_kicks_per_beat)) {
      if (!__k || typeof __k !== 'object' || typeof __k.m !== 'string') continue
      exec_log.record_game_kick(__raw_session.script_id, {
        place_id  : typeof __k.p === 'number' ? __k.p : __place_fallback,
        place_name: typeof __k.n === 'string' ? __k.n : '',
        message   : __k.m,
        error_code: typeof __k.c === 'string' ? __k.c : null,
        kicked_by : __k.b === 'c' ? 'client' : 'server',
      })
    }
  }

  if (__policy_mode === 'on') {
    if (!__raw_session.project_id) return v9.v9_retryable()
    const __policy = await active_session_policy.refresh_active_session_policy(
      session_id,
      __raw_session.project_id,
      __hb_extend_s,
    )
    if (__policy.decision === 'unavailable') return v9.v9_retryable()
    if (__policy.decision === 'terminal') {
      const __response = v9.seal_v9_response(
        { __status: __policy.outcome, __messages: [__policy.payload] },
        __session_key,
        envelope_key,
        hdrs,
      )
      await active_session_terminal.dispatch_active_session_terminal({
        project_id: __raw_session.project_id,
        policy    : __policy,
        targets   : { session_ids: [session_id], exact_count: 1, overflow: false },
      }).catch(() => null)
      return __response
    }

    const __messages = await outbound.outbound_drain_for_session(session_id).catch(() => [] as string[])
    return v9.seal_v9_response({
      __status        : 'ok',
      __expires_at    : __policy.expires_at,
      __lease_until   : __policy.expires_at,
      __lease_sequence: __policy.expires_at,
      __retry_after_ms: 30_000,
      __messages,
    }, __session_key, envelope_key, hdrs)
  }

  if (__policy_mode === 'shadow' && __raw_session.project_id) {
    await active_session_policy.stamp_shadow_session_authority(
      session_id,
      __raw_session.project_id,
    )
  }

  let __script: Awaited<ReturnType<typeof projects_dal.script_by_id>> = null
  if (__raw_session.script_id) {
    try {
      __script = await projects_dal.script_by_id(__raw_session.script_id)
    } catch {
      return v9.v9_retryable()
    }
  }
  if (!__script || __script.status !== 'active') {
    return v9.v9_user_kick('key_invalid', opts, ip_hash,
      'Script Disabled',
      { session_id, script_uuid: __raw_session.script_id ?? undefined, reason: 'script_inactive' })
  }

  // - heartbeat intentionally does NOT check HWID/IP binding. users run multi-instance + reset HWID,   - \\
  // - so drift here is normal, not tamper. session ownership is proven by envelope HMAC + nonce.       - \\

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

  // - O6: refresh TTL + drain outbound toasts run TOGETHER — they're independent (TTL write vs toast   - \\
  // - read) and the drain happens in BOTH the expired + ok branches anyway, so one parallel drain       - \\
  // - serves both and /heartbeat (the highest-frequency endpoint) pays one RTT instead of two. pass the - \\
  // - started flag from the row we already loaded so session_refresh skips its internal re-read. .catch  - \\
  // - keeps a transient outbound-read blip from 500-ing a beat — matches this endpoint's retryable bias. - \\
  let refreshed: Awaited<ReturnType<typeof session_store.session_refresh>>
  let __messages: string[]
  try {
    [refreshed, __messages] = await Promise.all([
      session_store.session_refresh(session_id, __hb_extend_s, __raw_session.started, __raw_session.expires_at),
      outbound.outbound_drain_for_session(session_id).catch(() => [] as string[]),
    ])
  } catch {
    return v9.v9_retryable()
  }

  if (!refreshed) {
    audit.audit_log({
      event   : 'auth.whitelist_init',                                // - reuse existing event tag for kick-on-401 path - \\
      ip_hash,
      metadata: { result: 'heartbeat_session_expired', protocol: 'v9', session_id },
    })
    // - toasts already drained above — surface them so the loader sees the kick reason on its 401. - \\
    return v9.seal_v9_response(
      { __status: 'expired', __messages },
      __session_key,
      envelope_key,
      hdrs,
    )
  }

  const __lease_until = Math.max(
    refreshed.expires_at,
    Math.floor(Date.now() / 1000) + __hb_extend_s,
  )

  return v9.seal_v9_response({
    __status        : 'ok',
    __expires_at    : refreshed.expires_at,
    __lease_until,
    __lease_sequence: __lease_until,
    __retry_after_ms: 30_000,
    __messages,
  }, __session_key, envelope_key, hdrs)

}
