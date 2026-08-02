import { NextRequest, NextResponse } from 'next/server'
import * as ak1                    from '@core/crypto/ak1'
import * as envelope               from '@core/crypto/envelope'
import { consume_nonce,
         type nonce_scope }        from '@core/security/nonce_store'
import * as audit                  from '@core/logger/audit'
import * as middleware             from '@core/security/requestGuard'
import * as hash                   from '@core/crypto/hash'
import * as users_dal              from '@core/database/dal/users'
import { banned_hwid_add }         from '@core/database/dal/banned_hwids'
import * as projects_dal           from '@core/database/dal/projects'
import { send_tamper_alert_webhook } from '@core/webhooks/discord_alert_webhook'
import * as blacklist             from '@core/blacklist/blacklist_config'
import * as env                    from '@/lib/env'
import { __heartbeat_nonce_max_uses } from '@/lib/constants'
import * as exec_log               from '@core/cache/exec_log'

// - shared v9 request/response wrapping. each controller calls parse_v9_request to get a verified  - \\
// - body OR a 401 NextResponse to return immediately. seal_v9_response builds the AK1+envelope     - \\
// - reply. nonce consumption + audit failure logging happen here so controllers never forget them. - \\
// -                                                                                                 - \\
// - all v9 auth failures collapse to ONE generic 401 wire response — clients see no detail. real    - \\
// - reason goes to the audit log via audit_auth_failure for ops tooling.                             - \\

// !!! TYPES !!! \\

export interface v9_parse_ok<T> {
  ok    : true
  body  : T
  ts    : number
  nonce : string
  ip    : string
  ip_hash: string
}

export interface v9_parse_err {
  ok      : false
  response: NextResponse
  // - exposed so callers can escalate specific failure types into tamper bans (envelope_sig in     - \\
  // - particular indicates a forged HMAC — only an attacker would produce that).                    - \\
  reason  : audit.auth_failure_reason
  // - ip_hash precomputed during parse; exposed so escalation paths reuse it instead of recomputing. - \\
  ip_hash : string
  // - on envelope_sig ONLY: AK1 decrypt succeeded so the inner body is recoverable. UNVERIFIED —     - \\
  // - use only for best-effort blacklisting (hwid / script_uuid), NEVER for an auth decision.        - \\
  unverified_body?: unknown
}

export type v9_parse_result<T> = v9_parse_ok<T> | v9_parse_err

export interface v9_parse_opts {
  endpoint     : string                             // - audit log tag, e.g. 'v9.init'                          - \\
  scope        : nonce_scope                        // - 'init' | 'start' | 'heartbeat' | 'preload'             - \\
  envelope_key : string                             // - derived per-controller (init: user_key; rest: session)  - \\
  nonce_ttl_s  : number                             // - >= envelope ts tolerance (60s) so replays stay blocked - \\
  rate_hdrs    : Record<string, string>             // - to be merged into any error response                    - \\
  // - extra fields surfaced into the audit failure entry (key prefix, session_id) - \\
  extra       ?: { key_prefix?: string; session_id?: string }
  // - OPTIONAL exec-log context. ONLY auth_init sets this; when present, every failure helper below   - \\
  // - emits a /sync/executor-fingerprinting log entry. mutable — the controller updates its fields    - \\
  // - (hwid_hash, script_id, loader_version) as identity resolves; helpers read the latest values.    - \\
  exec_ctx    ?: exec_log.exec_log_ctx
}

// !!! GENERIC ERROR HELPER !!! \\

// - one wire response for every v9 auth failure. status 401, plain text, no body detail. matches    - \\
// - the existing v8 plain-text style so loaders that fall through to the generic-error kick path     - \\
// - get the same UX. real reason lives only in the audit log.                                         - \\
const __ERR_BODY = '! authentication error'

// - belt-and-suspenders cache kill on every v9 response. middleware already sets these for /api/v9/* - \\
// - but stamping them on the controller response too means a CF Page Rule / Origin Rule misconfig    - \\
// - can never silently start caching a 1-shot auth token. THREE headers cover browsers / RFC-9213    - \\
// - CDNs / CF-specific cache tier — see middleware.apply_cf_cache_headers for the full rationale.    - \\
export const __NO_CACHE_HEADERS = {
  'Cache-Control'                : 'no-store, private',
  'CDN-Cache-Control'            : 'no-store',
  'Cloudflare-CDN-Cache-Control' : 'no-store',
} as const

/**
 * @description build a generic 401 + audit the real reason. callers return this directly.
 * @param {audit.auth_failure_reason} reason
 * @param {v9_parse_opts} opts
 * @param {string} ip_hash
 * @param {Record<string, unknown>} [meta]
 * @param {string} [client_code] - OPTIONAL non-sensitive, plain-ASCII code the loader maps to a
 *   specific kick_message key (e.g. 'expired' → "Session Expired"). when set, the wire body becomes
 *   `! <client_code>` instead of the opaque Mandarin catch-all. use ONLY for reasons the user may
 *   safely learn (session gone/expired). NEVER for envelope/sig/replay/schema — leave those opaque.
 * @returns {NextResponse}
 */
export function v9_unauthorized(

  reason      : audit.auth_failure_reason,
  opts        : v9_parse_opts,
  ip_hash     : string,
  meta       ?: Record<string, unknown>,
  client_code ?: string,

): NextResponse {

  audit.audit_auth_failure({
    reason,
    endpoint  : opts.endpoint,
    ip_hash,
    key_prefix: opts.extra?.key_prefix,
    session_id: opts.extra?.session_id,
    metadata  : meta,
  })

  // - exec-log: emit a failure entry when auth_init supplied a context (no-op for other controllers). - \\
  if (opts.exec_ctx) exec_log.record_fail(opts.exec_ctx, reason)
  exec_log.record_loader_error({
    endpoint   : opts.endpoint,
    reason,
    ip_hash,
    key_prefix : opts.extra?.key_prefix,
    session_id : opts.extra?.session_id,
    script_uuid: typeof meta?.script_uuid === 'string' ? meta.script_uuid : undefined,
    detail     : typeof meta?.reason === 'string' ? meta.reason : undefined,
  })

  // - client_code present → emit the friendly ASCII token (loader maps it to a kick_message key,    - \\
  // - same mechanism as v9_rate_limited's bare `! rate_limit`). otherwise stay opaque (Mandarin)     - \\
  // - so wire-probers learn nothing about sensitive auth failures.                                   - \\
  const __body = client_code ? `! ${client_code}` : __ERR_BODY
  return new NextResponse(__body, {
    status : 401,
    headers: { ...opts.rate_hdrs, ...__NO_CACHE_HEADERS, 'Content-Type': 'text/plain; charset=utf-8' },
  })

}

/**
 * @description build a generic 429 — for completeness; controllers usually short-circuit before
 *   they get into here (rate limit gate is the very first check). centralized so the wire body is
 *   consistent. body MUST be the bare `! rate_limit` token so the loader's kick_by_server_code
 *   maps it to kick_message.rate_limit and renders the structured "Too Many Requests" dialog
 *   instead of falling through to the generic fallback kick.
 * @param {Record<string, string>} rate_hdrs
 * @returns {NextResponse}
 */
export function v9_rate_limited(rate_hdrs: Record<string, string>): NextResponse {
  return new NextResponse('! rate_limit', {
    status : 429,
    headers: { ...rate_hdrs, ...__NO_CACHE_HEADERS },
  })
}

/**
 * @description build a 503 RETRYABLE response for transient INFRA failures (a PG/Redis call THREW,
 *   so we genuinely don't know if the session is alive). the body is a plain token that does NOT
 *   start with `! `, so the loader treats it as a transport failure (Path A — retry with cool-off)
 *   instead of a server rejection (Path B — instant kick). kicking a user over a 200ms DB blip or a
 *   cache-purge → PG stampede is wrong; let the next heartbeat retry once the dependency recovers.
 * @returns {NextResponse} 503 plain text
 */
export function v9_retryable(): NextResponse {
  return new NextResponse('http_unavailable', {
    status : 503,
    headers: { ...__NO_CACHE_HEADERS, 'Content-Type': 'text/plain; charset=utf-8' },
  })
}

/**
 * @description user-facing failure: the loader RENDERS the supplied message verbatim as the kick
 *   reason. use ONLY for failures the legitimate user needs to understand (HWID mismatch, key
 *   banned/expired/invalid). the wire body still starts with `'! '` so the loader's existing
 *   `__sealed_kick_by_key('access_denied', msg)` path picks it up.
 *   NEVER use this for envelope/sig/replay/schema failures — those collapse to v9_unauthorized so
 *   an attacker probing the wire learns nothing about WHY their request was rejected.
 * @param {audit.auth_failure_reason} reason - audit-only label
 * @param {v9_parse_opts} opts
 * @param {string} ip_hash
 * @param {string} user_message - displayed to the user as kick reason; no '! ' prefix needed
 * @param {Record<string, unknown>} [meta]
 * @returns {NextResponse} 403 plain text
 */
export function v9_user_kick(

  reason       : audit.auth_failure_reason,
  opts         : v9_parse_opts,
  ip_hash      : string,
  user_message : string,
  meta        ?: Record<string, unknown>,

): NextResponse {

  audit.audit_auth_failure({
    reason,
    endpoint  : opts.endpoint,
    ip_hash,
    key_prefix: opts.extra?.key_prefix,
    session_id: opts.extra?.session_id,
    metadata  : meta,
  })

  // - exec-log: emit a failure entry when auth_init supplied a context (no-op for other controllers). - \\
  if (opts.exec_ctx) exec_log.record_fail(opts.exec_ctx, reason, user_message)
  // - enrich from exec_ctx (the SAME resolved identity the exec-log uses) so HWID/Discord columns aren't - \\
  // - blank when the kick site didn't thread meta. session_id stays empty pre-/start (no session yet).   - \\
  const __hwid    = (typeof meta?.hwid_hash  === 'string' ? meta.hwid_hash  : undefined) ?? opts.exec_ctx?.hwid_hash
  const __script  =  typeof meta?.script_uuid === 'string' ? meta.script_uuid : undefined
  const __discord =  opts.exec_ctx?.discord_id ?? undefined
  // - hwid mismatch only: the bound (before) + presented (after) HWID hashes, threaded from the call site. - \\
  const __prev_hwid = typeof meta?.prev_hwid_hash === 'string' ? meta.prev_hwid_hash : undefined
  const __new_hwid  = typeof meta?.new_hwid_hash  === 'string' ? meta.new_hwid_hash  : undefined
  // - thread the loader version into the ERRLOG detail only (never into user_message, which is the      - \\
  // - literal wire body the loader substring-matches to trigger self-heal). without this an              - \\
  // - outdated_loader entry records only 'OUTDATED_LOADER', so an operator cannot tell whether the       - \\
  // - client sent a genuinely old version or sent no parseable lv at all (which lands as 0). that gap    - \\
  // - is what made the 2026-07-29 incident un-diagnosable from the logs alone. - \\
  const __detail = (typeof meta?.lv === 'number')
    ? `${user_message} lv=${meta.lv}`
    : user_message
  exec_log.record_loader_error({
    endpoint     : opts.endpoint,
    reason,
    ip_hash,
    key_prefix   : opts.extra?.key_prefix,
    session_id   : opts.extra?.session_id,
    hwid_hash    : __hwid,
    prev_hwid_hash: __prev_hwid,
    new_hwid_hash : __new_hwid,
    script_uuid  : __script,
    detail       : __detail,
  })
  // - kick-log: a real Aegis kick card the player saw (`! <message>`). message-centric operator view. - \\
  exec_log.record_loader_kick({
    kind         : 'kick',
    message      : user_message,
    reason,
    endpoint     : opts.endpoint,
    ip_hash,
    key_prefix   : opts.extra?.key_prefix,
    session_id   : opts.extra?.session_id,
    hwid_hash    : __hwid,
    prev_hwid_hash: __prev_hwid,
    new_hwid_hash : __new_hwid,
    discord_id   : __discord,
    script_uuid  : __script,
  })

  return new NextResponse(`! ${user_message}`, {
    status : 403,
    headers: { ...opts.rate_hdrs, ...__NO_CACHE_HEADERS, 'Content-Type': 'text/plain; charset=utf-8' },
  })

}

// !!! TAMPER DETECTION → AUTO-BAN !!! \\

// - server-detectable tamper categories. type codes are STABLE — surfaced in kick reason text       - \\
// - ('Tampering detected! ( type N )') so ops + users can correlate on a single number.              - \\
// -   1 = envelope HMAC forge        — only an attacker can produce a wrong sig with a valid nonce  - \\
// -   2 = bootstrap forged           — bsdata verifier (sd/va/vb) doesn't match BOOTSTRAP_SECRET    - \\
// -   3 = session binding mismatch   — heartbeat (ip, hwid) tuple ≠ what /v9/start bound            - \\
// - reserved for loader-side report endpoint (future):                                                 - \\
// -   4 = bsdata HMAC fail (slot 21) — pre-loadstring _bsdata0 modified                              - \\
// -   5 = anti-tamper hook detected  — loader's gated_anti_tamper rejected stdlib swap               - \\
export type tamper_type_code = 1 | 2 | 3 | 4 | 5 | 6

const __TAMPER_LABELS: Record<tamper_type_code, string> = {
  1: 'envelope_sig',
  2: 'bootstrap_forged',
  3: 'binding_mismatch',
  4: 'bsdata_hmac',
  5: 'anti_tamper',
  6: 'owner_blacklist',
}

/**
 * @description tamper detected → ban the credentials at the appropriate scope, audit, and return
 *   the user-facing kick. ban tier is derived from inputs:
 *     - whitelisted (user_id present)  → user_ban (status=banned) + banned_hwid_add (project-scoped)
 *     - FFA          (user_id null)    → banned_hwid_add only (no users row to ban)
 *   ban_duration_s controls expiry: null = permanent (server-detected types 1/2/3 default), number
 *   = unix-seconds TTL (loader-detected types 4/5 — both 24h). DB writes are best-
 *   effort: a transient failure logs but never blocks the kick response.
 * @param {object} input
 * @returns {Promise<NextResponse>} 403 plain text "! Tampering detected! ( type N )"
 */
export async function v9_tamper_kick(input: {

  type_code       : tamper_type_code
  opts            : v9_parse_opts
  ip_hash         : string
  project_id      : string                    // - required: HWID ban is project-scoped               - \\
  ban_duration_s ?: number | null             // - null = permanent (default for server-detected)     - \\
  user_id        ?: string | null             // - null/undefined = FFA path → HWID-only ban          - \\
  hwid_hash      ?: string | null             // - required for HWID ban; if null, only user_ban runs - \\
  roblox_username?: string | null             // - data-only label for admin visibility               - \\
  reason_override?: string                    // - replaces the auto "Tampering detected (...)" reason - \\
  meta           ?: Record<string, unknown>

}): Promise<NextResponse> {

  const { type_code, opts, ip_hash, project_id, ban_duration_s, user_id, hwid_hash, roblox_username, reason_override, meta } = input
  const __label    = __TAMPER_LABELS[type_code] ?? 'unknown'
  const __duration = ban_duration_s === undefined ? null : ban_duration_s
  const __ban_until: number | null = __duration === null
    ? null
    : Math.floor(Date.now() / 1000) + __duration
  // - reason precedence: explicit override → config reason (core/blacklist/_tamper_blacklist.json) → - \\
  // - auto-generated fallback. lets ops retune ban reasons without a code change.                     - \\
  const __ban_reason = reason_override ?? blacklist.tamper_reason(type_code) ?? (__duration === null
    ? `Tampering detected (type ${type_code} — ${__label})`
    : `Tampering detected (type ${type_code} — ${__label}, ${Math.round(__duration / 3600)}h)`)

  let __ban_user_ok = false
  let __ban_hwid_ok = false

  // - whitelisted path: ban the users row so the key won't auth via /init even from a fresh HWID. - \\
  if (user_id) {
    try {
      await users_dal.user_ban({
        user_id,
        ban_reason: __ban_reason,
        ban_until : __ban_until,
      })
      __ban_user_ok = true
    } catch (e) {
      console.log(`[ - V9_TAMPER - ] user_ban failed user=${user_id} type=${type_code}:`, (e as Error).message)
    }
  }

  // - HWID ban: applies to BOTH FFA and whitelisted (defense in depth on whitelisted). project- - \\
  // - scoped via the project_id passed by caller. requires hwid_hash; skipped silently if absent. - \\
  if (project_id && hwid_hash) {
    try {
      await banned_hwid_add({
        project_id,
        hwid_hash,
        reason         : __ban_reason,
        ban_until      : __ban_until,
        source         : `tamper_${type_code}`,
        roblox_username: roblox_username ?? null,
        ip_hash        : ip_hash         ?? null,                   // - data-only audit trail - \\
      })
      __ban_hwid_ok = true
    } catch (e) {
      console.log(`[ - V9_TAMPER - ] hwid_ban failed hwid=${hwid_hash.slice(0, 8)}... type=${type_code}:`, (e as Error).message)
    }
  }

  audit.audit_auth_failure({
    reason    : 'envelope_sig',
    endpoint  : opts.endpoint,
    ip_hash,
    key_prefix: opts.extra?.key_prefix,
    session_id: opts.extra?.session_id,
    hwid_hash : hwid_hash ?? undefined,
    metadata  : {
      tamper_type    : type_code,
      tamper_label   : __label,
      ban_scope      : user_id ? 'hwid+user' : 'hwid',
      ban_duration_s : __duration,
      ban_until      : __ban_until,
      banned_user_id : user_id          ?? null,
      banned_user_ok : __ban_user_ok,
      banned_hwid_ok : __ban_hwid_ok,
      roblox_username: roblox_username  ?? null,
      project_id,
      ...(meta ?? {}),
    },
  })

  // - exec-log: emit a failure entry when auth_init supplied a context (no-op for other controllers). - \\
  if (opts.exec_ctx) exec_log.record_fail(opts.exec_ctx, __label, __ban_reason)
  // - prefer the explicit tamper hwid, fall back to exec_ctx; discord from exec_ctx (resolved user). - \\
  const __t_hwid    = (hwid_hash ?? undefined) ?? opts.exec_ctx?.hwid_hash
  const __t_script  =  typeof meta?.script_uuid === 'string' ? meta.script_uuid : undefined
  const __t_discord =  opts.exec_ctx?.discord_id ?? undefined
  exec_log.record_loader_error({
    endpoint   : opts.endpoint,
    reason     : `tamper:${__label}`,
    ip_hash,
    key_prefix : opts.extra?.key_prefix,
    session_id : opts.extra?.session_id,
    hwid_hash  : __t_hwid,
    script_uuid: __t_script,
    detail     : __ban_reason,
  })
  // - kick-log: the exact tamper kick card the player saw (mirrors the `! Tampering detected...` body). - \\
  exec_log.record_loader_kick({
    kind       : 'tamper',
    message    : `Tampering detected! ( type ${type_code} )`,
    reason     : `tamper:${__label}`,
    endpoint   : opts.endpoint,
    ip_hash,
    key_prefix : opts.extra?.key_prefix,
    session_id : opts.extra?.session_id,
    hwid_hash  : __t_hwid,
    discord_id : __t_discord,
    script_uuid: __t_script,
    detail     : __ban_reason,
  })

  // - fire-and-forget alert webhook. one site covers init / start / heartbeat / script_serve — all - \\
  // - four controllers route their tamper kicks through this function, so a single webhook fire    - \\
  // - here means owners see every tamper type without per-caller wiring. user_row is fetched on   - \\
  // - demand for the discord/key/executor enrichment; FFA (no user_id) skips that lookup.           - \\
  void (async () => {
    try {
      const __alert_url = await projects_dal.project_alert_logs_wh(project_id)
      if (!__alert_url) return
      let __user_row: Awaited<ReturnType<typeof users_dal.user_macro_feed_by_id>> | null = null
      if (user_id) __user_row = await users_dal.user_macro_feed_by_id(user_id).catch(() => null)
      // - some callers pass script_uuid via meta (audit_log already spreads meta into metadata); - \\
      // - others don't. when absent, the webhook helper falls back to project_id in the Script field. - \\
      const __script_uuid = typeof meta?.script_uuid === 'string' ? meta.script_uuid as string : null
      await send_tamper_alert_webhook(__alert_url, {
        type_code,
        tamper_label  : __label,
        ban_duration_s: __duration,
        hwid_hash     : hwid_hash ?? null,
        ip_hash,
        project_id,
        script_uuid   : __script_uuid,
        discord_id    : __user_row?.discord_id ?? null,
        executor      : __user_row?.last_executor ?? null,
        user_key      : __user_row?.user_key ?? null,
        roblox_username: roblox_username ?? null,
      })
    } catch (e) {
      console.log('[ - V9_TAMPER - ] alert webhook fire failed:', (e as Error).message)
    }
  })()

  return new NextResponse(`! Tampering detected! ( type ${type_code} )`, {
    status : 403,
    headers: { ...opts.rate_hdrs, ...__NO_CACHE_HEADERS, 'Content-Type': 'text/plain; charset=utf-8' },
  })

}

// !!! REQUEST PARSE !!! \\

/**
 * @description AK1-decrypt the inbound wire token, verify the v9 envelope (HMAC + ts + nonce),
 *   consume the nonce in the DB, and return the inner body. on any failure returns a v9_parse_err
 *   carrying a pre-built 401 response so controllers can `if (!parsed.ok) return parsed.response`.
 *   the AK1 layer is unchanged from v8 — only the AK1 plaintext format is different (envelope vs
 *   raw body json).
 * @param {NextRequest} req
 * @param {string} ak1_key - user_key (init) or session_user_key (post-/init)
 * @param {string} ak1_token - the AK1-encrypted envelope JSON (the `?t=` param value)
 * @param {v9_parse_opts} opts
 * @returns {Promise<v9_parse_result<T>>}
 */
export async function parse_v9_request<T = unknown>(

  req       : NextRequest,
  ak1_key   : string,
  ak1_token : string,
  opts      : v9_parse_opts,

): Promise<v9_parse_result<T>> {

  const ip      = middleware.get_client_ip(req)
  const __sec   = env.session_secret()
  const ip_hash = await hash.hash_ip(ip, __sec)

  // - 1. AK1 decrypt — keeps the existing wire-cipher layer; envelope sits inside.                - \\
  const __plain = ak1.ak1_decrypt(ak1_token, ak1_key)
  if (__plain === null) {
    return { ok: false, reason: 'envelope_parse', ip_hash, response: v9_unauthorized('envelope_parse', opts, ip_hash, { stage: 'ak1' }) }
  }

  // - 2. envelope open — HMAC verify + ts freshness check (constant-time inside open_v9).         - \\
  const __opened = envelope.open_v9<T>(__plain, opts.envelope_key)
  if (!__opened.ok) {
    const __reason: audit.auth_failure_reason =
      __opened.reason === 'sig'    ? 'envelope_sig'    :
      __opened.reason === 'stale'  ? 'envelope_stale'  :
      __opened.reason === 'future' ? 'envelope_future' :
                                     'envelope_parse'
    // - forged HMAC: the AK1 plaintext is still a valid envelope, so recover the inner body for the - \\
    // - caller to blacklist the offending hwid/key. best-effort; stays undefined if anything throws. - \\
    let __unverified: unknown
    if (__opened.reason === 'sig') {
      try { __unverified = JSON.parse((JSON.parse(__plain) as { b: string }).b) } catch { /* leave undefined */ }
    }
    const __skew_meta = typeof __opened.skew_s === 'number'
      ? { skew_s: __opened.skew_s }
      : undefined
    return {
      ok             : false,
      reason         : __reason,
      ip_hash,
      unverified_body: __unverified,
      response       : v9_unauthorized(__reason, opts, ip_hash, __skew_meta),
    }
  }

  // - 3. nonce consume — atomic count-and-cap via Redis (INCR+EX) with PG fallback. replay = false.   - \\
  // -    only the heartbeat ENDPOINT tolerates up to N uses (HTTP-layer retries resend the same nonce - \\
  // -    → benign). gate on endpoint, NOT scope: script_serve shares the 'heartbeat' nonce bucket (so - \\
  // -    a nonce can't be replayed across the two) but stays strictly single-use — otherwise a        - \\
  // -    captured heartbeat nonce could be replayed to script_serve within the 6-use budget to pull   - \\
  // -    the script. every other endpoint (init/start/proxy) is single-use too.                       - \\
  const __nonce_max = opts.endpoint === 'v9.heartbeat' ? __heartbeat_nonce_max_uses : 1
  const __consumed  = await consume_nonce(__opened.n, opts.scope, opts.nonce_ttl_s, __nonce_max)
  if (!__consumed) {
    return { ok: false, reason: 'nonce_replay', ip_hash, response: v9_unauthorized('nonce_replay', opts, ip_hash, { nonce_prefix: __opened.n.slice(0, 8) }) }
  }

  return { ok: true, body: __opened.body, ts: __opened.ts, nonce: __opened.n, ip, ip_hash }

}

// !!! RESPONSE SEAL !!! \\

/**
 * @description seal a response body in a v9 envelope, AK1-encrypt with the same key as the request,
 *   and build a NextResponse. used by every v9 controller for the success path.
 * @param {unknown} body - JSON-serializable response body
 * @param {string} ak1_key - same key used for the inbound parse
 * @param {string} envelope_key - same envelope key used for the inbound parse, OR the s2c-derived
 *   variant if the controller wants strict directional separation. controllers pass whichever they
 *   chose at request-parse time.
 * @param {Record<string, string>} extra_hdrs - rate-limit headers etc
 * @returns {NextResponse}
 */
export function seal_v9_response(

  body         : unknown,
  ak1_key      : string,
  envelope_key : string,
  extra_hdrs   : Record<string, string> = {},

): NextResponse {

  const __sealed_envelope = envelope.seal_v9(body, envelope_key)
  const __ak1_wrapped     = ak1.ak1_encrypt(__sealed_envelope, ak1_key)

  return new NextResponse(__ak1_wrapped, {
    status : 200,
    headers: { ...extra_hdrs, ...__NO_CACHE_HEADERS, 'Content-Type': 'text/plain; charset=utf-8' },
  })

}

/**
 * @description seal a SMALL response body in the v9 envelope (AK1-wire), then append a large already-
 *   encrypted body blob AFTER a single '\n' separator. the wire envelope uses the 16-char alphanumeric
 *   AK1 alphabet so it NEVER contains '\n' — the loader splits on the first '\n', wire-decrypts only the
 *   small head, and takes the remainder verbatim. this avoids AK1-wire-encrypting (2 chars/byte) a
 *   ~370KB body that the loader would otherwise have to decrypt TWICE (once unwrapping the wire
 *   envelope, once decrypting the inner reblob). the trailer is identical crypto to the inline `s`
 *   field (still the AK1-b64 reblob under rk) — only its delivery position changes.
 * @param {unknown} body - small JSON body (k/w/m/g/...) — MUST NOT include the big script body
 * @param {string} trailer - the body blob delivered raw after the separator (AK1-b64 reblob)
 * @param {string} ak1_key - same key used for the inbound parse
 * @param {string} envelope_key - same envelope key used for the inbound parse
 * @param {Record<string, string>} extra_hdrs - rate-limit headers etc
 * @returns {NextResponse}
 */
export function seal_v9_response_with_trailer(

  body         : unknown,
  trailer      : string,
  ak1_key      : string,
  envelope_key : string,
  extra_hdrs   : Record<string, string> = {},

): NextResponse {

  const __sealed_envelope = envelope.seal_v9(body, envelope_key)
  const __ak1_wrapped     = ak1.ak1_encrypt(__sealed_envelope, ak1_key)

  return new NextResponse(__ak1_wrapped + '\n' + trailer, {
    status : 200,
    headers: { ...extra_hdrs, ...__NO_CACHE_HEADERS, 'Content-Type': 'text/plain; charset=utf-8' },
  })

}
