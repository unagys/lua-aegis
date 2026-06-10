import { NextRequest, NextResponse }  from 'next/server'
import { createHash, randomBytes }    from 'node:crypto'
import * as middleware                from '@core/security/requestGuard'
import * as ak1                       from '@core/crypto/ak1'
import * as hash                      from '@core/crypto/hash'
import * as audit                     from '@core/logger/audit'
import * as exec_log                  from '@core/cache/exec_log'
import * as session_store             from '@core/security/session_store'
import * as sessions_dal              from '@core/database/dal/sessions'
import * as activity_dal              from '@core/database/dal/activity'
import * as users_dal                 from '@core/database/dal/users'
import * as projects_dal              from '@core/database/dal/projects'
import { send_ffa_exec_webhook,
         send_exec_log_webhook }      from '@core/webhooks/discord_exec_webhook'
import { derive_cdn_key,
         derive_ffa_cdn_key,
         derive_inner_key,
         derive_rekey_key,
         derive_weave_key }           from '@core/crypto/derive_key'
import { derive_envelope_key }        from '@core/crypto/envelope'
import { _derive_cdn_marker }         from '@core/loader/wrap_script'
import { get_script_file_cached }     from '@core/storage/r2'
import { __FORMAT2_MIN_LOADER_VERSION,
         __WEAVE_MIN_LOADER_VERSION,
         __BODY_TRAILER_MIN_LOADER_VERSION }  from '@core/loader/loader_version'
import * as v9                        from './_v9_envelope'
import * as blacklist                 from '@core/blacklist/blacklist_config'
import { check_rate_limit, rl_key_ip } from '@core/security/rateLimit'
import { __auth_uuid_re,
         __auth_active_session_ttl_s } from '@/lib/constants'
import * as env                       from '@/lib/env'

// - audit C1 — server per-session re-key. for a format-2 script, R2 holds CORE = AK1(branded-luraph, IK)  - \\
// - where IK = derive_inner_key(uuid, obf_build) NEVER leaves the server. at /start we decrypt CORE with   - \\
// - IK, then re-encrypt with rk = derive_rekey_key(session_env_key, session.hwid) — a per-session key the  - \\
// - loader recomputes locally (it holds the env key from /init + the /init canonical hwid) but which is    - \\
// - never transmitted. so a captured CORE / preload blob is inert without a live authenticated /start.     - \\
// - returns the re-keyed blob (base64url) or null for format-1 / any failure (caller falls back to the     - \\
// - legacy cdn_key path). NEVER logs IK / rk / the blob.                                                    - \\
// - Layer A flag: extend the per-session rk re-key to format-1 scripts (close the /pl cdn_key leak  - \\
// - without re-upload). OFF by default → format-1 keeps the legacy cdn_key path (zero behavior change). - \\
function __fmt1_rekey_enabled(): boolean {
  return process.env.LUA_AEGIS_FMT1_REKEY === '1'
}

// - when on, the re-keyed body `s` is delivered OUTSIDE the wire envelope (as a '\n'-separated trailer) - \\
// - instead of nested inside it. the loader then wire-decrypts only the small {k,w,m,g} head and        - \\
// - decrypts the reblob ONCE (not twice) — kills the double-AK1 cost that made big scripts freeze. same - \\
// - crypto (s is still the AK1-b64 reblob under rk); only its position in the response changes. OFF →   - \\
// - legacy inline `s` (old loaders unaffected; the loader auto-detects the trailer by the '\n').        - \\
function __body_trailer_enabled(): boolean {
  return process.env.LUA_AEGIS_BODY_TRAILER === '1'
}

/**
 * @description seal the /start response. when the body trailer is enabled AND a re-keyed body `s` is
 *   present, deliver `s` as a '\n'-separated trailer outside the wire envelope (single-decrypt on the
 *   loader); otherwise fall back to the legacy inline seal. identical crypto either way.
 * @param {Record<string, unknown>} body - the assembled /start body (may contain `s`)
 * @param {string} ak1_key
 * @param {string} envelope_key
 * @param {Record<string, string>} hdrs
 * @returns {NextResponse}
 */
function __seal_start(
  body           : Record<string, unknown>,
  ak1_key        : string,
  envelope_key   : string,
  hdrs           : Record<string, string>,
  loader_version : number,
): NextResponse {

  // - trailer only when: flag on + a body `s` exists + the loader is new enough to split it (else a   - \\
  // - stale loader would wire-decrypt the '\n'+reblob and fail /start). version-gated like format-2.  - \\
  if (
    __body_trailer_enabled() &&
    typeof body.s === 'string' &&
    loader_version >= __BODY_TRAILER_MIN_LOADER_VERSION
  ) {
    const { s, ...small } = body
    return v9.seal_v9_response_with_trailer(small, s, ak1_key, envelope_key, hdrs)
  }
  return v9.seal_v9_response(body, ak1_key, envelope_key, hdrs)

}

function __start_rate_limit_enabled(): boolean {
  return process.env.LUA_AEGIS_START_RATE_LIMIT === '1'
}

async function __rekey_core(
  script_row  : { id: string; obf_format?: number; obf_build?: string | null; obfuscated_file_path: string | null } | null,
  session_id  : string,
  session_hwid: string,
  bs_secret   : string,
): Promise<string | null> {

  if (!script_row || !script_row.obfuscated_file_path) return null
  const __fmt = script_row.obf_format ?? 1

  let user_obf: string | null
  if (__fmt >= 2) {
    // - format-2: R2 holds AK1(branded-luraph, IK); IK never leaves the server. - \\
    if (!script_row.obf_build) return null
    let core: string
    try   { core = await get_script_file_cached(script_row.obfuscated_file_path) }
    catch { return null }
    user_obf = ak1.ak1_decrypt_b64(core, derive_inner_key(script_row.id, script_row.obf_build, bs_secret))
  } else {
    // - Layer A (format-1 rk): R2 holds the branded-luraph blob plaintext-at-rest. re-key ONLY when - \\
    // - the flag is on; off → null → caller falls back to the legacy cdn_key path (unchanged).        - \\
    if (!__fmt1_rekey_enabled()) return null
    try   { user_obf = await get_script_file_cached(script_row.obfuscated_file_path) }
    catch { return null }
  }
  if (!user_obf) return null

  const session_env_key = derive_envelope_key(bs_secret, session_id, 'session')
  const rk              = derive_rekey_key(session_env_key, session_hwid)
  return ak1.ak1_encrypt_b64(user_obf, rk)

}

// - constant-weave (C1.a): the per-session weave field `g`. when a script is WOVEN the loader needs   - \\
// - the per-script key W to drive its __uw decoder. W = derive_weave_key(weave_id) is AK1-encrypted    - \\
// - under the SAME per-session rk the format-2 reblob uses (HWID-bound, recomputed by the loader from  - \\
// - the /init env key + canonical hwid, NEVER transmitted). un-woven scripts → null → no `g` → loader  - \\
// - stays on the legacy 1-arg wrapper. mirrors __rekey_core's rk derivation exactly so the loader-side - \\
// - rk matches. works for any obf_format (weave rides on rk, independent of the format-2 reblob).      - \\
function __weave_field(
  script_row  : { obf_weave?: boolean; weave_id?: string | null } | null,
  session_id  : string,
  session_hwid: string,
  bs_secret   : string,
): string | null {

  if (!script_row?.obf_weave || !script_row.weave_id) return null
  const W  = derive_weave_key(script_row.weave_id, bs_secret)
  const rk = derive_rekey_key(derive_envelope_key(bs_secret, session_id, 'session'), session_hwid)
  return ak1.ak1_encrypt_b64(W, rk)

}

/**
 * @description format-2 rollout guard. a re-keyed body can only be decoded by a loader new enough to run
 *   the per-session re-key path. if the session's loader (loader_version stashed at /init) is older than
 *   the format-2 minimum, kick OUTDATED_LOADER so the loader self-heals to a new build instead of getting
 *   an undecryptable blob. returns the kick response, or null when the loader is allowed to proceed.
 * @param {number} obf_format - script's obfuscation format (1 = legacy, 2 = re-keyed)
 * @param {Record<string, unknown> | null | undefined} metadata - session metadata (carries loader_version)
 * @param {v9.v9_parse_opts} opts
 * @param {string} ip_hash
 * @param {string} session_id
 * @returns {NextResponse | null}
 */
function __format2_loader_guard(
  obf_format: number,
  obf_weave : boolean,
  metadata  : Record<string, unknown> | null | undefined,
  opts      : v9.v9_parse_opts,
  ip_hash   : string,
  session_id: string,
): NextResponse | null {

  // - a body ships re-keyed when fmt2 (always) OR fmt1 w/ rekey-flag → loader must support reblob.  - \\
  // - a body ships the weave key `g` when the script is WOVEN → loader must thread W. either one     - \\
  // - needs a new-enough loader; gate against the highest applicable minimum, OUTDATED→self-heal so  - \\
  // - a stale loader never gets an undecodable reblob or a broken arity-2 woven wrapper.             - \\
  const __needs_reblob = obf_format >= 2 || __fmt1_rekey_enabled()
  if (!__needs_reblob && !obf_weave) return null
  const __min = Math.max(
    __needs_reblob ? __FORMAT2_MIN_LOADER_VERSION : 0,
    obf_weave      ? __WEAVE_MIN_LOADER_VERSION   : 0,
  )
  const __session_lv = typeof metadata?.loader_version === 'number' ? metadata.loader_version as number : 0
  if (__session_lv < __min) {
    return v9.v9_user_kick('outdated_loader', opts, ip_hash, 'OUTDATED_LOADER',
      { session_id, reason: obf_weave && !__needs_reblob ? 'weave_needs_new_loader' : 'format2_needs_new_loader' })
  }
  return null

}

// - v9 nonce TTL for /start. 5min covers the full envelope tolerance window even if the loader        - \\
// - is delayed between /init and /start by user pause / network hiccup.                                - \\
const __nonce_ttl_start_s = 5 * 60

// - /start velocity guard: format-2 makes a live /start mandatory to obtain a runnable re-keyed body, - \\
// - so cap per-IP farming of reblobs here (mirror /pl). window/max looser than /pl since a legit exec - \\
// - hits /start once. in-memory bucket is fine on pm2 fork-single.                                     - \\
const __START_RATE_WINDOW_MS = 60_000
const __START_RATE_MAX_IP    = 30
const __NO_CACHE_HEADERS = {
  'Cache-Control'                : 'no-store, private',
  'CDN-Cache-Control'            : 'no-store',
  'Cloudflare-CDN-Cache-Control' : 'no-store',
} as const

// !!! v9 START BODY SHAPE !!! \\

// - v9 drops the legacy {n, ts, s, sd, va, vb} payload — n+ts are envelope fields, s (session sig)    - \\
// - is replaced by envelope HMAC verification (proof of session_id possession because envelope_key is - \\
// - derived from session_id). sd/va/vb verifiers stay as inner body fields because they prove the     - \\
// - bootstrap was server-rendered (separate concern from session liveness).                            - \\
interface v9_start_body {
  sd : number             // - bsdata seed                                                              - \\
  va : number             // - verifier_a = parseInt(md5(secret+sd)[0..8], 16)                          - \\
  vb : number             // - verifier_b = parseInt(md5(secret+sd)[8..16], 16)                         - \\
  h ?: string             // - PINNED-HWID: canonical __hwid (64-hex) the loader stored at /init from   - \\
                          // - TutorialState. when present + valid, /start commits THIS as the device    - \\
                          // - binding instead of re-hashing the (drifting) live header — keeps the bind  - \\
                          // - stable across sessions so /init's pin check doesn't false-mismatch later.   - \\
}

// - validate session_info.uid as a plausible Roblox UserId (positive integer, no leading zero, <=15   - \\
// - digits). session_info is AK1-only (outside the envelope HMAC/nonce) so uid is attacker-controllable; - \\
// - rejecting junk keeps the lifetime users.roblox_uids registry from being poisoned with garbage. a    - \\
// - present-but-malformed uid falls through to the SAME tamper handling as a stripped uid (kick when    - \\
// - the cap is configured). RESIDUAL: valid-but-fake numbers still register — fully closing that needs  - \\
// - a check-without-commit RPC or a /start rate limit (follow-up, not in this change).                  - \\
function __valid_roblox_uid(raw: unknown): string {

  if (raw == null) return ''
  const __s = String(raw)
  return /^[1-9]\d{0,14}$/.test(__s) ? __s : ''

}

/**
 * @description GET /api/v9/auth/start/:session_id — v9 signed handshake (step 2/2).
 *   wire: ?t=<ak1+envelope({sd,va,vb})>&i=<ak1(session_info)>
 *   verifies envelope (HMAC + nonce + ts), validates bsdata verifiers against BOOTSTRAP_SECRET,
 *   re-checks HWID from executor fingerprint header (NOT skipped in dev — v9 is stricter than v8),
 *   writes (ip_hash, hwid_hash, executor) onto bound_* columns for heartbeat enforcement, returns
 *   AK1+envelope-wrapped { k: cdn_key, w: ws_token }.
 * @param {NextRequest} req
 * @param {{ session: string }} params
 * @returns {Promise<NextResponse>}
 */
export async function handle_v9_auth_start(

  req   : NextRequest,
  params: { session: string },

): Promise<NextResponse> {

  const ip   = middleware.get_client_ip(req)
  const hdrs: Record<string, string> = {}

  const { session: session_id } = params
  const t = req.nextUrl.searchParams.get('t')
  const i = req.nextUrl.searchParams.get('i')

  const __sec      = env.session_secret()
  const __ip_hash  = await hash.hash_ip(ip, __sec)

  // - hwid_device = hash of the LIVE header (pin ignored) — the real device id used for BAN writes so   - \\
  // - a ban is recorded against the device, not an attacker-chosen body.h pin, and so it matches what   - \\
  // - /v9/init's ban gate checks. '?' sentinel when no header. binding/commit below use the pin path.   - \\
  const __start_fp     = middleware.get_executor_fingerprint(req)
  const hwid_device    = await hash.hash_hwid(__start_fp?.fingerprint ?? '?', __sec)

  // - schema gates BEFORE any DB hit - \\
  const __opts_pre: v9.v9_parse_opts = { endpoint: 'v9.start', scope: 'start', envelope_key: '', nonce_ttl_s: 0, rate_hdrs: hdrs, extra: { session_id } }
  if (!t)                                 return v9.v9_unauthorized('schema',           __opts_pre, __ip_hash, { missing: 't' })
  if (!__auth_uuid_re.test(session_id))   return v9.v9_unauthorized('schema',           __opts_pre, __ip_hash, { reason: 'session_id_format' })

  // - optional per-IP velocity guard BEFORE the DB hit. default OFF: Roblox/NAT false positives were   - \\
  // - the reason loader-path rate limits were removed. enable only if ops accepts that tradeoff.        - \\
  if (__start_rate_limit_enabled()) {
    const __rl_start = check_rate_limit(rl_key_ip('v9.start', ip), __START_RATE_WINDOW_MS, __START_RATE_MAX_IP)
    if (!__rl_start.allowed) {
      audit.audit_auth_failure({ reason: 'rate_limit_key', endpoint: 'v9.start', ip_hash: __ip_hash, metadata: { stage: 'rate_limit' } })
      exec_log.record_loader_error({ endpoint: 'v9.start', reason: 'rate_limit', ip_hash: __ip_hash, detail: 'per-IP velocity guard (429)' })
      return new NextResponse('! rate_limit', { status: 429, headers: { ...__NO_CACHE_HEADERS, 'Content-Type': 'text/plain; charset=utf-8' } })
    }
  }

  const session = await session_store.session_get(session_id)
  if (!session) return v9.v9_unauthorized('session_not_found', __opts_pre, __ip_hash, { session_id })

  // - cross-protocol guard: refuse v8 rows. legacy v8-issued sessions don't carry envelope_key   - \\
  // - material and would fall apart at the envelope-HMAC check below anyway, but failing fast    - \\
  // - here keeps audit logs cleaner and prevents a noisy "envelope_sig" tamper trigger on rows   - \\
  // - that simply came from the wrong protocol.                                                   - \\
  if (session.protocol_version === 'v8') {
    return v9.v9_unauthorized('session_not_found', __opts_pre, __ip_hash, { session_id, reason: 'wrong_protocol' })
  }

  // - derive the per-session envelope key from session_id (deterministic; loader has the same key  - \\
  // - it received in the /v9/init response).                                                        - \\
  const __bs_secret  = env.req_secret_strict('BOOTSTRAP_SECRET', 'lua-aegis-dev-bootstrap')
  const envelope_key = derive_envelope_key(__bs_secret, session_id, 'session')

  const opts: v9.v9_parse_opts = {
    endpoint    : 'v9.start',
    scope       : 'start',
    envelope_key,
    nonce_ttl_s : __nonce_ttl_start_s,
    rate_hdrs   : hdrs,
    extra       : { session_id },
  }

  // - parse + verify envelope. AK1 layer uses session.key (the user_key from /init). escalate     - \\
  // - envelope_sig failures into auto-ban (type 1) since only an attacker can produce a forged sig. - \\
  // - TEMPORARY ban (not permanent) so a transient envelope/clock bug can't lock a real user out     - \\
  // - forever; duration from _tamper_blacklist.json (invalid_signature). consistent with init/hb/serve. - \\
  const parsed = await v9.parse_v9_request<v9_start_body>(req, session.key, t, opts)
  if (!parsed.ok) {
    if (parsed.reason === 'envelope_sig') {
      const __uname_ts = typeof session.metadata?.roblox_username === 'string' ? session.metadata.roblox_username as string : null
      return v9.v9_tamper_kick({ type_code: 1, opts, ip_hash: __ip_hash, project_id: session.project_id ?? '', ban_duration_s: blacklist.invalid_signature_ban_seconds(), user_id: session.user_id ?? null, hwid_hash: hwid_device, roblox_username: __uname_ts })
    }
    return parsed.response
  }
  const { body, ip_hash } = parsed

  // !!! FFA SHORTCUT !!! \\
  if (session.key_label === 'ffa') {

    const updated_ffa = await session_store.session_start(session_id, __auth_active_session_ttl_s)
    if (!updated_ffa) return v9.v9_unauthorized('session_expired', opts, ip_hash, { session_id, stage: 'ffa_start' })

    // - hoist script_row: needed for the H3 build_tag (FFA cdn_key rotation), the format-2 guard, and - \\
    // - the per-session re-key. reused by the exec webhook below so we don't double-fetch.             - \\
    const __script_ffa = await projects_dal.script_by_id(updated_ffa.script_uuid).catch(() => null)

    // - format-2 rollout guard: a re-keyed FFA body needs a loader new enough to decode it. stale     - \\
    // - loader → OUTDATED_LOADER → self-heal (never an undecryptable blob).                            - \\
    const __g_ffa = __format2_loader_guard(__script_ffa?.obf_format ?? 1, __script_ffa?.obf_weave ?? false, updated_ffa.metadata, opts, ip_hash, session_id)
    if (__g_ffa) return __g_ffa

    // - bind (ip, hwid, executor) on top-level columns so heartbeat enforces the tuple. - \\
    let __executor_ffa: string | null = null
    let session_info_ffa: Record<string, unknown> | null = null
    if (i) {
      const raw_si = ak1.ak1_decrypt(i, updated_ffa.key)
      if (raw_si) { try { session_info_ffa = JSON.parse(raw_si) } catch { session_info_ffa = null } }
    }
    if (typeof session_info_ffa?.executor === 'string') __executor_ffa = session_info_ffa.executor

    await sessions_dal.session_set_binding(session_id, updated_ffa.project_id ?? '', {
      ip_hash,
      hwid_hash: updated_ffa.hwid,
      executor : __executor_ffa,
    }).catch(e => console.log('[ - V9_START - ] ffa session_set_binding failed:', (e as Error).message))

    audit.audit_log({
      event    : 'auth.whitelist_start',
      ip_hash,
      script_id: updated_ffa.script_uuid,
      metadata : { result: 'ok_ffa', protocol: 'v9', session_id, executions: updated_ffa.executions },
    })

    // - H3: FFA cdn_key rotates with the build tag so a captured key dies on re-upload. legacy blobs - \\
    // - (obf_build null) fall back to the original static formula and keep decrypting.                 - \\
    const ffa_cdn_key   = derive_ffa_cdn_key(updated_ffa.script_uuid, __bs_secret, __script_ffa?.obf_build ?? null)
    const __ws_token_ff = randomBytes(24).toString('base64url')

    // - C1: per-session re-key for format-2 FFA scripts. null for format-1 → loader uses cdn_key path. - \\
    const __reblob_ffa  = await __rekey_core(__script_ffa, session_id, updated_ffa.hwid, __bs_secret)

    try {
      await session_store.session_set_metadata(session_id, updated_ffa.project_id, {
        executor: __executor_ffa,
        uid     : session_info_ffa?.uid != null ? String(session_info_ffa.uid) : null,
        device  : typeof session_info_ffa?.device === 'string' ? session_info_ffa.device : null,
        region  : typeof session_info_ffa?.region === 'string' ? session_info_ffa.region : null,
        place_id: session_info_ffa?.pid    != null ? String(session_info_ffa.pid)        : null,
        ws_token: __ws_token_ff,
      })
    } catch { /* non-fatal — loader falls back to HTTP heartbeat */ }

    void activity_dal.activity_log_event({
      project_id: updated_ffa.project_id,
      script_id : updated_ffa.script_uuid,
      user_id   : null,
      key_id    : null,
      hwid_hash : updated_ffa.hwid,
      ip_hash,
      executor  : __executor_ffa,
      device    : typeof session_info_ffa?.device === 'string' ? session_info_ffa.device : null,
      region    : typeof session_info_ffa?.region === 'string' ? session_info_ffa.region : null,
      place_id  : session_info_ffa?.pid != null ? String(session_info_ffa.pid) : null,
      metadata  : { protocol: 'v9', session_id, ffa: true, uid: session_info_ffa?.uid ?? null },
    })

    // - back LGS_ScriptExecutions macro. fire-and-forget; counter drift is acceptable. - \\
    void projects_dal.script_increment_total_executions(updated_ffa.script_uuid)

    if (updated_ffa.project_id) {
      void (async () => {
        try {
          const wh_url     = await projects_dal.project_exec_logs_wh(updated_ffa.project_id!)
          const script_row = __script_ffa
          if (wh_url) {
            // - job_id captured at /v9/init from loader's body.j (Roblox game.JobId) and stashed on session metadata. - \\
            const __job_id_ffa = typeof updated_ffa.metadata?.job_id === 'string' && (updated_ffa.metadata.job_id as string).length > 0
              ? (updated_ffa.metadata.job_id as string)
              : null
            await send_ffa_exec_webhook(wh_url, {
              hwid       : updated_ffa.hwid,
              executor   : __executor_ffa,
              script_name: script_row?.name ?? updated_ffa.script_uuid,
              script_id  : updated_ffa.script_uuid,
              session_id ,
              job_id     : __job_id_ffa,
            })
          }
        } catch { /* webhook errors must never surface */ }
      })()
    }

    // - cdn_marker: server-bound binding the script wrapper verifies. without BS_SECRET the loader  - \\
    // - cannot forge this value, so a leaked cdn_key alone can't run the wrapped script standalone.  - \\
    const __ffa_marker = _derive_cdn_marker(ffa_cdn_key, updated_ffa.script_uuid, __bs_secret)
    // - s = re-keyed body (format-2 only). loader decrypts it with the rk it recomputes locally; for  - \\
    // - format-1 it's absent and the loader uses the cdn_key path. NEVER logged.                       - \\
    const __body_ffa: Record<string, unknown> = { k: ffa_cdn_key, w: __ws_token_ff, m: __ffa_marker }
    if (__reblob_ffa) __body_ffa.s = __reblob_ffa
    // - g = per-session weave key W (woven scripts only). loader decrypts with the rk it recomputes. - \\
    const __g_weave_ffa = __weave_field(__script_ffa, session_id, updated_ffa.hwid, __bs_secret)
    if (__g_weave_ffa) __body_ffa.g = __g_weave_ffa
    // - graceful leak gate (P0.2): tell the loader NOT to publish getgenv().__uw for a SECURE local-uw - \\
    // - woven script (decoder leak closed). legacy woven → omit wpl → loader keeps publishing (woven   - \\
    // - body still resolves __uw, no break). only set for woven scripts that are confirmed local-uw.   - \\
    if (__script_ffa?.obf_weave && __script_ffa?.weave_local_uw) __body_ffa.wpl = false
    return __seal_start(__body_ffa, updated_ffa.key, envelope_key, hdrs,
      typeof updated_ffa.metadata?.loader_version === 'number' ? updated_ffa.metadata.loader_version as number : 0)

  }

  // !!! WHITELISTED PATH !!! \\

  // - HWID at /start — PINNED-HWID resolution (mirrors /v9/init). priority:                          - \\
  // -   1. body.h pin (canonical 64-hex __hwid the loader stored at /init from TutorialState) — the    - \\
  // -      STABLE device id; using it keeps the binding identical across sessions so /init's pin check  - \\
  // -      never false-mismatches even when the executor drifts the live header (Delta) or omits it.    - \\
  // -   2. live header hash — first-ever run before a pin exists.                                       - \\
  // -   3. session.hwid — header absent too (Potassium intermittent); reuse the /init-bound value so    - \\
  // -      we never false-kick. anti-sharing is enforced by instance_limit + IP-gate, not this commit.  - \\
  const __pin_start = (typeof body.h === 'string' && /^[0-9a-f]{64}$/.test(body.h)) ? body.h : null
  const fp = __start_fp   // - reuse the fingerprint already read at the top (avoids a second header parse) - \\
  const client_hwid = __pin_start
    ?? (fp ? await hash.hash_hwid(fp.fingerprint, __sec) : session.hwid)

  // - bsdata verifier check (proves the bootstrap was server-rendered with our secret). mismatch = - \\
  // - forged bootstrap → tamper type 2 → auto-ban.                                                  - \\
  const md5_hex    = createHash('md5').update(__bs_secret + (body.sd >>> 0)).digest('hex')
  const expected_a = (parseInt(md5_hex.slice(0,  8), 16)) >>> 0
  const expected_b = (parseInt(md5_hex.slice(8, 16), 16)) >>> 0
  if (expected_a !== (body.va >>> 0) || expected_b !== (body.vb >>> 0)) {
    const __uname_v2 = typeof session.metadata?.roblox_username === 'string' ? session.metadata.roblox_username as string : null
    return v9.v9_tamper_kick({ type_code: 2, opts, ip_hash, project_id: session.project_id ?? '', ban_duration_s: null, user_id: session.user_id ?? null, hwid_hash: hwid_device, roblox_username: __uname_v2, meta: { sd: body.sd, session_id } })
  }

  // - decrypt session info (executor / uid / device / region / place_id) BEFORE session_start so we - \\
  // - can run rbx_account_limit pre-flight without leaving an orphan started-but-rejected session.   - \\
  // - session.key is identical to the post-start updated.key (session_start only flips started flag + - \\
  // - bumps TTL); the AK1 decrypt depends only on the user_key value, not on start state.            - \\
  let session_info: Record<string, unknown> | null = null
  if (i) {
    const raw_si = ak1.ak1_decrypt(i, session.key)
    if (raw_si) { try { session_info = JSON.parse(raw_si) } catch { session_info = null } }
  }

  // - rbx_account_limit pre-flight. lifetime distinct-Roblox-uid registry on users.roblox_uids is    - \\
  // - what we cap against; new uids only count when they would push the array past the project's     - \\
  // - limit, so re-using an already-registered uid never trips this.                                  - \\
  if (session.user_id && session.project_id) {
    const __rbx_uid_pf = __valid_roblox_uid(session_info?.uid)
    if (__rbx_uid_pf) {
      // - atomic check-AND-register (TOCTOU-safe): the RPC row-locks the user, appends the uid only   - \\
      // - when not-already-present AND under the cap, returns the resulting count (or -1 = over cap).  - \\
      // - replaces the old read-then-write which let concurrent /start calls exceed the cap by N.      - \\
      // - registering here (pre session_start) is harmless — the registry is lifetime-distinct uids.   - \\
      const __settings_pf = await projects_dal.project_settings_by_id(session.project_id).catch(() => null)
      const __limit       = __settings_pf?.rbx_account_limit ?? 0
      const __new_count   = await users_dal.user_try_track_roblox_uid(session.user_id, __rbx_uid_pf, __limit > 0 ? __limit : 0)
      if (__new_count < 0) {
        return v9.v9_user_kick('key_invalid', opts, ip_hash,
          `Roblox account limit reached (${__limit}). This key is already linked to the maximum number of Roblox accounts.`,
          { session_id, reason: 'rbx_account_limit', limit: __limit })
      }
    } else if (session_info != null) {
      // - DAL-AUTHZ-3: the loader SENT session_info but uid is stripped/null — a tamper to dodge the   - \\
      // - per-account cap (a no-uid request can't be counted, so without this it silently bypasses).  - \\
      // - FP-safe: only enforced when the cap is actually configured (finite, >0). old loaders that   - \\
      // - send NO session_info at all (session_info == null) hit neither branch → never kicked.        - \\
      const __settings_nf = await projects_dal.project_settings_by_id(session.project_id).catch(() => null)
      const __limit_nf    = __settings_nf?.rbx_account_limit ?? Infinity
      if (__limit_nf !== Infinity && __limit_nf > 0) {
        return v9.v9_user_kick('key_invalid', opts, ip_hash,
          'Session identity incomplete — please re-run the script.',
          { session_id, reason: 'rbx_uid_missing' })
      }
    }
  }

  const updated = await session_store.session_start(session_id, __auth_active_session_ttl_s)
  if (!updated) return v9.v9_unauthorized('session_expired', opts, ip_hash, { session_id })

  const __executor: string | null = typeof session_info?.executor === 'string' ? session_info.executor : null

  // - persist session binding for heartbeat enforcement. bound_hwid_hash uses the CURRENT /start  - \\
  // - probe (client_hwid) — not session.hwid from /init — so heartbeat compares against what the    - \\
  // - executor is sending NOW. matches the new "header is truth at /start" semantic.                 - \\
  await sessions_dal.session_set_binding(session_id, updated.project_id ?? '', {
    ip_hash,
    hwid_hash: client_hwid,
    executor : __executor,
  }).catch(e => console.log('[ - V9_START - ] session_set_binding failed:', (e as Error).message))

  // - COMMIT fingerprint to users row. /v9/init detects mismatch but never writes; /start is the   - \\
  // - sole write site. AWAITED (was fire-and-forget) so a subsequent /reset-hwid POST can't be       - \\
  // - overwritten by a still-pending write from this /start. race incident 2026-05-28: user clicks   - \\
  // - reset → /reset-hwid commits fingerprint=null → previous /start's async write lands → fingerprint - \\
  // - = old hwid → next /v9/init sees mismatch and kicks. await makes the write fully observable      - \\
  // - before /start returns. errors swallowed in-place (unique collision = sha256 birthday, vanishingly - \\
  // - rare) so /start still returns 200 and the user runs this round.                                   - \\
  if (updated.user_id) {
    try {
      await users_dal.user_set_fingerprint(updated.user_id, client_hwid)
    } catch (e) {
      console.log('[ - V9_START - ] user_set_fingerprint failed:', (e as Error).message)
    }
  }

  audit.audit_log({
    event    : 'auth.whitelist_start',
    ip_hash,
    key_id   : updated.key_id ?? undefined,
    hwid     : client_hwid,
    script_id: updated.script_uuid,
    metadata : { result: 'ok', protocol: 'v9', session_id, executions: updated.executions },
  })

  // - cdn_key derivation. ffa_mode script with a whitelisted user_key still needs the FFA-derived  - \\
  // - key because preload picks based on script_row.ffa_mode.                                       - \\
  const __script = await projects_dal.script_by_id(updated.script_uuid).catch(() => null)

  // - format-2 rollout guard (same as FFA branch): stale loader meeting a re-keyed body → OUTDATED kick. - \\
  const __g_wl = __format2_loader_guard(__script?.obf_format ?? 1, __script?.obf_weave ?? false, updated.metadata, opts, ip_hash, session_id)
  if (__g_wl) return __g_wl

  const cdn_key  = __script?.ffa_mode
    ? derive_ffa_cdn_key(updated.script_uuid, __bs_secret, __script?.obf_build ?? null)
    : derive_cdn_key(body.sd >>> 0, body.va >>> 0, body.vb >>> 0, __bs_secret)

  // - C1: per-session re-key for format-2 scripts. null for format-1 → loader uses cdn_key path. - \\
  const __reblob_wl = await __rekey_core(__script, session_id, updated.hwid, __bs_secret)

  const __ws_token = randomBytes(24).toString('base64url')

  // - back LGS_ScriptExecutions macro. runs for both whitelist + FFA-with-script_key paths in the    - \\
  // - whitelist branch. fire-and-forget. - \\
  void projects_dal.script_increment_total_executions(updated.script_uuid)

  if (updated.user_id) {
    void users_dal.user_increment_exec(updated.user_id)
    void users_dal.user_set_last_exec(updated.user_id, {
      executor: __executor,
      place_id: session_info?.pid != null ? String(session_info.pid) : null,
    })
    // - lifetime distinct-Roblox-account registry. survives sessions/activity retention so the - \\
    // - dashboard's total_roblox_accounts doesn't regress when older rows get purged.            - \\
    const __rbx_uid = __valid_roblox_uid(session_info?.uid)
    if (__rbx_uid) void users_dal.user_track_roblox_uid(updated.user_id, __rbx_uid)
  }

  // - critical write: ws_token MUST land BEFORE the response returns. await this. - \\
  try {
    await session_store.session_set_metadata(session_id, updated.project_id, {
      executor: __executor,
      uid     : session_info?.uid    != null ? String(session_info.uid)    : null,
      device  : typeof session_info?.device === 'string' ? session_info.device : null,
      region  : typeof session_info?.region === 'string' ? session_info.region : null,
      place_id: session_info?.pid    != null ? String(session_info.pid)    : null,
      ws_token: __ws_token,
    })
  } catch { /* non-fatal — WS upgrade just won't authenticate */ }

  void activity_dal.activity_log_event({
    project_id: updated.project_id,
    script_id : updated.script_uuid,
    user_id   : updated.user_id,
    key_id    : updated.key_id,
    hwid_hash : client_hwid,
    ip_hash,
    executor  : __executor,
    device    : typeof session_info?.device === 'string' ? session_info.device : null,
    region    : typeof session_info?.region === 'string' ? session_info.region : null,
    place_id  : session_info?.pid != null ? String(session_info.pid) : null,
    metadata  : { protocol: 'v9', session_id, uid: session_info?.uid ?? null },
  })

  // - whitelisted execution-log webhook. fire-and-forget: 3 DB lookups (webhook url, script row,    - \\
  // - user row, active sessions list, account counts) all happen off the response path. errors are   - \\
  // - swallowed — webhooks must never surface to the loader.                                          - \\
  // - displayed total_executions = user_row.total_executions + 1: the increment above is fire-and-    - \\
  // - forget so user_row hasn't been re-read post-increment; +1 reflects this just-fired execution.   - \\
  if (updated.user_id && updated.project_id) {
    const __user_id_wl    = updated.user_id
    const __project_id_wl = updated.project_id
    const __script_uuid   = updated.script_uuid
    const __hwid_wl       = client_hwid
    void (async () => {
      try {
        // - reuse the __script row already fetched above (Redis-cached) instead of a 3rd lookup —  - \\
        // - mirrors the FFA branch which reuses __script_ffa.                                        - \\
        const script_row = __script
        const [wh_url, user_row, active_sessions, account_counts] = await Promise.all([
          projects_dal.project_exec_logs_wh(__project_id_wl),
          users_dal.user_macro_feed_by_id(__user_id_wl),
          sessions_dal.sessions_active_by_user(__user_id_wl),
          sessions_dal.roblox_account_counts_by_user_ids([__user_id_wl]),
        ])
        if (!wh_url || !user_row) return
        const __job_id_wl = typeof updated.metadata?.job_id === 'string' && (updated.metadata.job_id as string).length > 0
          ? (updated.metadata.job_id as string)
          : null
        await send_exec_log_webhook(wh_url, {
          hwid               : __hwid_wl,
          executor           : __executor,
          discord_id         : user_row.discord_id ?? null,
          user_key           : user_row.user_key,
          total_executions   : user_row.total_executions + 1,
          registered_accounts: account_counts.get(__user_id_wl) ?? 0,
          active_sessions    : active_sessions.length,
          session_id         ,
          job_id             : __job_id_wl,
          script_name        : script_row?.name ?? __script_uuid,
          script_id          : __script_uuid,
          fingerprint_inputs : {
            country   : typeof session_info?.region === 'string' ? session_info.region : '',
            executor  : __executor ?? '',
            ip        : ip_hash,
            roblox_uid: session_info?.uid != null ? String(session_info.uid) : '',
          },
        })
      } catch { /* webhook errors must never surface */ }
    })()
  }

  const __wl_marker = _derive_cdn_marker(cdn_key, updated.script_uuid, __bs_secret)
  // - s = re-keyed body (format-2 only); absent for format-1. NEVER logged. - \\
  const __body_wl: Record<string, unknown> = { k: cdn_key, w: __ws_token, m: __wl_marker }
  if (__reblob_wl) __body_wl.s = __reblob_wl
  // - g = per-session weave key W (woven scripts only). loader decrypts with the rk it recomputes. - \\
  const __g_weave_wl = __weave_field(__script, session_id, updated.hwid, __bs_secret)
  if (__g_weave_wl) __body_wl.g = __g_weave_wl
  // - graceful leak gate (P0.2): wpl=false → loader skips the getgenv().__uw publish for this local-uw - \\
  // - woven script (leak closed). legacy woven → omit → loader keeps publishing (no break). see loader. - \\
  if (__script?.obf_weave && __script?.weave_local_uw) __body_wl.wpl = false
  return __seal_start(__body_wl, updated.key, envelope_key, hdrs,
    typeof updated.metadata?.loader_version === 'number' ? updated.metadata.loader_version as number : 0)

}
