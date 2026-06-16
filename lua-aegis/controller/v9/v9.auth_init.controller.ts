import { NextRequest, NextResponse }  from 'next/server'
import * as middleware                from '@core/security/requestGuard'
import * as hash                      from '@core/crypto/hash'
import * as audit                     from '@core/logger/audit'
import * as session_store             from '@core/security/session_store'
import type { whitelist_init_response } from '@/models'
import * as projects_dal              from '@core/database/dal/projects'
import * as users_dal                 from '@core/database/dal/users'
import * as sessions_dal              from '@core/database/dal/sessions'
import { banned_hwid_check }          from '@core/database/dal/banned_hwids'
import { resolve_key }                from '@core/auth/key_resolver'
import { resolve_or_fetch_discord_profile } from '@/controller/v3/discord/v3.discord_user.controller'
import { resolve_country }            from '@core/security/geo'
import { createHmac }                 from 'node:crypto'
import * as v9                        from './_v9_envelope'
import { derive_envelope_key }        from '@core/crypto/envelope'
import { send_hwid_reset_alert_webhook } from '@core/webhooks/discord_alert_webhook'
import { __auth_key_len,
         __auth_uuid_re,
         __auth_pre_session_ttl_s }   from '@/lib/constants'
import { read_min_loader_version }    from '@core/loader/loader_version'
import * as env                       from '@/lib/env'
import * as blacklist                 from '@core/blacklist/blacklist_config'
import * as exec_log                  from '@core/cache/exec_log'
import * as loader_testing            from '@core/cache/loader_testing'
import * as loader_dev                from '@core/cache/loader_dev'

// - v9 nonce TTLs. >= 5min so a captured envelope cannot be replayed during the timestamp tolerance - \\
// - window even if the original request's session has long since expired.                            - \\
const __nonce_ttl_init_s = 5 * 60

// - loader-side tamper ban lengths come from core/blacklist/_tamper_blacklist.json so ops can tune  - \\
// - them without a code change. fallback to 24h if the config read returns null (config never sets   - \\
// - 4/5 permanent — the loader can't be fully trusted on when to report).                            - \\

// !!! v9 INIT BODY SHAPE !!! \\

interface v9_init_body {
  p      : string             // - "<script_uuid>|<place_id>"                                       - \\
  h     ?: string             // - DEPRECATED: legacy UGS-TutorialState backup hwid. ignored server- - \\
                              // - side now (executor header is the sole source). kept on the interface  - \\
                              // - so old loaders that still send it don't trip schema validation.        - \\
  d     ?: string             // - executor label                                                    - \\
  r     ?: string             // - client region (ISO-2)                                             - \\
  v      : string             // - script version (numeric, no dots)                                  - \\
  lv    ?: number             // - loader version: unix-seconds timestamp baked pre-Luraph. absent   - \\
                              // - on old loaders (treated as 0). compared against __MIN_LOADER_VERSION. - \\
  u     ?: string             // - DATA-ONLY: roblox username (player.Name). stashed on session       - \\
                              // - metadata + on any banned_hwid row written for this session — helps  - \\
                              // - admins identify WHO got banned without cross-referencing by hash.    - \\
  j     ?: string             // - DATA-ONLY: Roblox game.JobId (server-instance UUID). stashed on    - \\
                              // - session.metadata.job_id for inclusion in execution-log webhooks.    - \\
                              // - empty string in Studio; server treats as "unknown" in payload.       - \\
  tamper?: number             // - LOADER-SIDE TAMPER REPORT (4=bsdata hmac fail, 5=anti-tamper hook,  - \\
                              // - 6=owner LGS_BLACKLIST). presence reroutes the request from normal   - \\
                              // - /init to the tamper-ban path. opaque on the wire (envelope-encrypted). - \\
  tr     ?: string            // - OWNER-BLACKLIST REASON (tamper=6 only): custom ban reason from       - \\
                              // - LGS_BLACKLIST(reason). ignored for other tamper types.                - \\
  kr     ?: { c: string; m?: string } // - LOADER-REPORTED KICK (telemetry only): c=reason code,      - \\
                              // - m=kick-card message. fired fire-and-forget for EVERY local kick so    - \\
                              // - the operator log sees kicks the server never decided. never bans.     - \\
  ru    ?: string | number    // - DATA-ONLY: Roblox UserId (LocalPlayer.UserId). used only for the      - \\
                              // - development-mode roblox-id allowlist (soft-filter). absent on old loaders. - \\
}

// - sanitize the loader-supplied username before storing/displaying. roblox usernames are 3-20 - \\
// - chars [A-Za-z0-9_], but we accept up to 32 + a wider charset to absorb display-name fallbacks - \\
// - and whitespace. anything else → null (we never want garbage in admin-facing UI).               - \\
function __safe_username(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const __trimmed = raw.trim()
  if (__trimmed.length === 0 || __trimmed.length > 64) return null
  if (!/^[A-Za-z0-9_ .\-]+$/.test(__trimmed))           return null
  return __trimmed
}

/**
 * @description /init forged-envelope escalation. a bad envelope HMAC can only come from an attacker
 *   (the AK1 wire layer already decrypted, so the cipher was right but the inner signature was
 *   forged). best-effort recover the script + hwid from the UNVERIFIED body and blacklist the hwid —
 *   plus the key's user if it resolves to a whitelisted entry — for 1 day with reason "invalid
 *   signature". falls back to a generic 401 when there's no project to scope the ban to.
 * @param {NextRequest} req
 * @param {string} k - user_key from the query string
 * @param {v9_init_body} body - UNVERIFIED inner body; used only to derive script_uuid + hwid
 * @param {v9.v9_parse_opts} opts
 * @param {string} ip_hash
 * @returns {Promise<NextResponse>}
 */
async function __kick_invalid_signature(

  req     : NextRequest,
  k       : string,
  body    : v9_init_body,
  opts    : v9.v9_parse_opts,
  ip_hash : string,

): Promise<NextResponse> {

  // - need a script_uuid to scope the HWID ban to a project. unparseable → generic 401, no leak. - \\
  const __p         = typeof body.p === 'string' ? body.p : ''
  const __pipe_idx  = __p.indexOf('|')
  const script_uuid = __pipe_idx === -1 ? __p : __p.slice(0, __pipe_idx)
  if (!__auth_uuid_re.test(script_uuid)) return v9.v9_unauthorized('envelope_sig', opts, ip_hash)

  // - hash the hwid the SAME way the normal path + ban gate do, so the ban matches on re-auth.    - \\
  // - executor header is the single source of truth (body.h removed). missing header → '?' so the - \\
  // - ban still lands on a stable per-project sentinel value.                                       - \\
  const __sec      = env.session_secret()
  const __exec_fp  = middleware.get_executor_fingerprint(req)
  const hwid       = await hash.hash_hwid(__exec_fp?.fingerprint ?? '?', __sec)

  const script_row = await projects_dal.script_by_id(script_uuid).catch(() => null)
  if (!script_row?.project_id) return v9.v9_unauthorized('envelope_sig', opts, ip_hash)

  // - resolve key best-effort to learn whether THIS device is the bound one. reuse the script row - \\
  // - already fetched above so resolve_key skips its internal script_by_id lookup (dedupe).        - \\
  const __resolved = await resolve_key(k, script_uuid, hwid, script_row).catch(() => null)

  // - M-7 PARITY for the envelope_sig path: only ESCALATE to a user-level ban when the request proves - \\
  // - it came from the bound device (resolved key's stored hwid === the live header hwid). a forged    - \\
  // - sig from an unbound / different device must NOT ban the key owner — a holder of a leaked/shared  - \\
  // - key could otherwise brick the owner from any machine (there is no /init rate limit). an attacker - \\
  // - can't force "proven": matching the stored hash needs a sha256 preimage of the executor           - \\
  // - fingerprint, and body.h is attacker-controllable so the pin is deliberately NOT trusted here.    - \\
  const __bound_hwid     = __resolved?.result?.hwid ?? null
  const __binding_proven = __bound_hwid !== null && __bound_hwid === hwid

  // - HWID-ban only against a REAL executor fingerprint; with no header the hwid is the '?' sentinel   - \\
  // - which would block every header-less caller on the project for the ban window, so skip it.        - \\
  const __ban_hwid = __exec_fp ? hwid : null

  // - unproven AND nothing safe to ban → silent 401, no escalation. the actual gate stays the envelope - \\
  // - HMAC + single-use nonce; the ban was only ever a best-effort tamper signal.                      - \\
  if (!__binding_proven && !__ban_hwid) {
    return v9.v9_unauthorized('envelope_sig', opts, ip_hash, { reported_via: 'init_sig', script_uuid })
  }

  return v9.v9_tamper_kick({
    type_code      : 1,
    opts,
    ip_hash,
    project_id     : script_row.project_id,
    ban_duration_s : blacklist.invalid_signature_ban_seconds(),
    user_id        : __binding_proven ? (__resolved?.user_id ?? null) : null,
    hwid_hash      : __ban_hwid,
    roblox_username: __safe_username(body.u),
    reason_override: blacklist.invalid_signature_reason(),
    meta           : { reported_via: 'init_sig', script_uuid, key_prefix: k.slice(0, 12), binding_proven: __binding_proven },
  })

}

/**
 * @description GET /api/v9/auth/init — v9 signed handshake (step 1/2).
 *   wire shape: ?t=<ak1(envelope_json)>&k=<user_key>
 *   envelope is HMAC-signed with derive_envelope_key(BOOTSTRAP_SECRET, user_key, 'init').
 *   on success returns AK1+envelope-wrapped whitelist_init_response.
 *   on any auth failure returns generic 401 + audit_auth_failure log entry.
 * @param {NextRequest} req
 * @returns {Promise<NextResponse>}
 */
export async function handle_v9_auth_init(req: NextRequest): Promise<NextResponse> {

  const ip   = middleware.get_client_ip(req)
  const hdrs: Record<string, string> = {}

  const url = req.nextUrl
  const t   = url.searchParams.get('t')
  const k   = url.searchParams.get('k')

  // - both params required; key length must match before we waste a DB hit on nonce_consume - \\
  if (!t || !k) {
    const __sec = env.session_secret()
    const __ip_hash = await hash.hash_ip(ip, __sec)
    return v9.v9_unauthorized('schema', { endpoint: 'v9.init', scope: 'init', envelope_key: '', nonce_ttl_s: 0, rate_hdrs: hdrs }, __ip_hash, { missing: !t ? 't' : 'k' })
  }
  if (k.length !== __auth_key_len) {
    const __sec = env.session_secret()
    const __ip_hash = await hash.hash_ip(ip, __sec)
    return v9.v9_unauthorized('schema', { endpoint: 'v9.init', scope: 'init', envelope_key: '', nonce_ttl_s: 0, rate_hdrs: hdrs }, __ip_hash, { reason: 'key_len' })
  }

  // - /v9/init envelope key: same shared master key the loader has baked in. derived from           - \\
  // - BOOTSTRAP_SECRET via 'bsdata-master-v1' (matches luaegisinit.luau / patch_loader.ts / build_   - \\
  // - bootstrap.ts substitution). hex form to align with derive_envelope_key signature; the loader   - \\
  // - hex-decodes any 64-char hex key inside hmac_sha256.hex().                                       - \\
  const __bs_secret    = env.req_secret_strict('BOOTSTRAP_SECRET', 'lua-aegis-dev-bootstrap')
  const envelope_key   = createHmac('sha256', __bs_secret).update('bsdata-master-v1').digest('hex')

  // - exec-log context for /sync/executor-fingerprinting/logs. mutable: filled in as identity        - \\
  // - resolves below; the shared v9 failure helpers emit a 'fail' entry, success sites call record_ok. - \\
  // - ONLY auth_init populates this, so no other v9 controller logs here.                              - \\
  const __exec_ctx: exec_log.exec_log_ctx = { executor: null }

  const opts: v9.v9_parse_opts = {
    endpoint    : 'v9.init',
    scope       : 'init',
    envelope_key,
    nonce_ttl_s : __nonce_ttl_init_s,
    rate_hdrs   : hdrs,
    extra       : { key_prefix: k.slice(0, 12) },
    exec_ctx    : __exec_ctx,
  }

  // - parse + verify envelope, consume nonce. on any failure returns pre-built 401 — EXCEPT a forged - \\
  // - envelope HMAC (envelope_sig): the AK1 layer decrypted fine, so only an attacker could produce  - \\
  // - a wrong signature. blacklist the hwid (+ key's user if whitelisted) for 1 day instead of a     - \\
  // - silent 401.                                                                                      - \\
  const parsed = await v9.parse_v9_request<v9_init_body>(req, k, t, opts)
  if (!parsed.ok) {
    if (parsed.reason === 'envelope_sig' && parsed.unverified_body) {
      return await __kick_invalid_signature(req, k, parsed.unverified_body as v9_init_body, opts, parsed.ip_hash)
    }
    return parsed.response
  }
  const { body, ip_hash } = parsed

  // - body shape validation - \\
  if (!body.p || typeof body.p !== 'string' || !body.v || typeof body.v !== 'string' || !/^\d{1,16}$/.test(body.v)) {
    return v9.v9_unauthorized('schema', opts, ip_hash, { reason: 'body_shape' })
  }

  // - loader version gate. lv is a unix-seconds timestamp baked pre-Luraph (anti-tamper). old      - \\
  // - loaders without lv or with a version older than the current minimum are immediately kicked.    - \\
  // - __MIN_LOADER_VERSION = 0 (default) means all loaders are accepted until build-loader writes    - \\
  // - core/loader/.min_loader_version. plain text body OUTDATED_LOADER so the loader can detect it. - \\
  const __loader_ver = typeof body.lv === 'number' ? body.lv : 0
  if (__loader_ver < read_min_loader_version()) {
    return v9.v9_user_kick('outdated_loader', opts, ip_hash,
      'OUTDATED_LOADER',
      { script_uuid: body.p.split('|')[0], lv: __loader_ver })
  }

  const __pipe_idx = body.p.indexOf('|')
  if (__pipe_idx === -1) return v9.v9_unauthorized('schema', opts, ip_hash, { reason: 'p_format' })
  const script_uuid = body.p.slice(0, __pipe_idx)
  const place_id    = body.p.slice(__pipe_idx + 1)
  if (!__auth_uuid_re.test(script_uuid)) return v9.v9_unauthorized('schema', opts, ip_hash, { reason: 'uuid_format' })
  if (!/^\d{1,20}$/.test(place_id))       return v9.v9_unauthorized('schema', opts, ip_hash, { reason: 'place_id_format' })

  const __roblox_uname = __safe_username(body.u)                       // - data-only label, may be null - \\
  const __roblox_userid = typeof body.ru === 'string' || typeof body.ru === 'number' ? String(body.ru) : null  // - data-only; dev-mode allowlist (soft) - \\

  const __iso2_re    = /^[A-Z]{2}$/
  const __ip_country = __iso2_re.test((body.r ?? '').toUpperCase())
    ? (body.r as string).toUpperCase()
    : await resolve_country(req)

  // - HWID resolution — PINNED-HWID (device pin). the executor `<name>-fingerprint` header is the     - \\
  // - device id, but it's UNSTABLE on some executors (Delta emits a different value every session;    - \\
  // - Potassium intermittently omits it) → re-hashing the live header every time false-kicked the     - \\
  // - SAME device (data: one user hit total_resets=11360). FIX: the loader pins the server's canonical - \\
  // - __hwid (= hash of the FIRST header) into TutorialState and replays it as body.h. when a valid    - \\
  // - pin arrives we use it DIRECTLY (already a 64-hex hash, same shape the heartbeat compares) so the  - \\
  // - binding stays stable across sessions. the hard kick below is UNCHANGED — a genuinely different    - \\
  // - device sends a different pin (or none) → mismatch → kick still fires. lock intact, drift gone.    - \\
  const __sec      = env.session_secret()
  const __exec_fp  = middleware.get_executor_fingerprint(req)
  if (__exec_fp) {
    __exec_ctx.executor = __exec_fp.header_name
  } else {
    // - no allowlisted header → record the raw unknown `<name>-fingerprint` (bounded) under the fixed - \\
    // - 'unregistered' group so the operator can discover new executors worth registering.            - \\
    const __unknown_fp = middleware.get_unknown_fingerprint_header(req)
    if (__unknown_fp) {
      __exec_ctx.executor            = 'unregistered'
      __exec_ctx.unregistered_header = __unknown_fp
    }
  }
  // - accept body.h ONLY when it's the canonical sha256-hex shape (what the loader stored from a prior - \\
  // - __hwid). anything else is ignored so a malformed pin can't poison the binding.                   - \\
  const __pin      = (typeof body.h === 'string' && /^[0-9a-f]{64}$/.test(body.h)) ? body.h : null
  if (!__pin && !__exec_fp) {
    // - no pin AND no header: nothing to identify the device with. kick (legacy wording) so the loader  - \\
    // - access_denied path renders it. once the loader pins __hwid this only hits true first-runs that  - \\
    // - also lack a header — rare, and a re-exec (header present) self-heals.                            - \\
    return v9.v9_user_kick('hwid_mismatch', opts, ip_hash,
      'HWID Mismatch, this key is bound to a different device.',
      { script_uuid, reason: 'no_fingerprint_header' })
  }
  // - TWO HWID VALUES, two roles (see PINNED-HWID security note):                                       - \\
  // -   hwid        = pin-or-header — STABLE identity for BINDING (drift-tolerant, what /init's bind    - \\
  // -                 check + the stored fingerprint use). body.h pin is attacker-controllable, which   - \\
  // -                 is FINE for binding (we WANT the device to pick a stable id for itself).          - \\
  // -   hwid_device = header ALWAYS (pin ignored) — used for the BAN gate + ban writes. a banned user   - \\
  // -                 must not slip the blacklist just by sending a different body.h, and a ban must be  - \\
  // -                 written against the real device id (header), not an attacker-chosen pin. spoofing  - \\
  // -                 the header is still possible but happens at the executor layer (as before the pin  - \\
  // -                 feature) — no regression. '?' sentinel when no header (pre-existing behaviour).    - \\
  const hwid        = __pin ?? await hash.hash_hwid(__exec_fp!.fingerprint, __sec)
  const hwid_device = await hash.hash_hwid(__exec_fp?.fingerprint ?? '?', __sec)

  // - exec-log: identity resolved — fill the context so every failure/success below logs richly. - \\
  __exec_ctx.hwid_hash      = hwid
  __exec_ctx.ip_hash        = ip_hash
  __exec_ctx.script_id      = script_uuid
  __exec_ctx.loader_version = __loader_ver

  const script_row = await projects_dal.script_by_id(script_uuid).catch(() => null)
  __exec_ctx.script_name = script_row?.name

  // !!! LOADER-REPORTED KICK (kr) — telemetry only, never bans !!! \\
  // - the loader fires a fire-and-forget report for EVERY kick it raises locally (invalid_key,         - \\
  // - bootstrap_missing, outdated_loader, script_fetch_failed, connection_failed, client_error, ...) so - \\
  // - the operator log captures kicks the SERVER never decided. this is NOT an auth attempt: log it +   - \\
  // - return benign, skip the whole init flow. no ban — a stolen key could only spam noise, and the     - \\
  // - /init rate-limit already caps that. c/m sanitized (slice) to block log-injection.                 - \\
  if (body.kr && typeof body.kr === 'object' && typeof body.kr.c === 'string') {
    exec_log.record_loader_kick({
      kind       : 'kick',
      endpoint   : 'v9.loader_kick',
      reason     : body.kr.c.slice(0, 64),
      message    : typeof body.kr.m === 'string' ? body.kr.m.slice(0, 300) : '',
      ip_hash,
      hwid_hash  : hwid,
      script_uuid,
      discord_id : __exec_ctx.discord_id ?? null,
      key_prefix : k.slice(0, 12),
      detail     : 'reported by loader',
    })
    return new NextResponse('ok', { status: 200, headers: hdrs })
  }

  // - M-7 fix: tamper-report branch moved BELOW the HWID binding check (see line ~424). previously - \\
  // - it fired here, before resolve_key + HWID verify — a stolen user_key could DoS the owner with  - \\
  // - body.tamper=5 from any machine. ban-duration lookup still goes through blacklist_config.       - \\

  // !!! HWID BLACKLIST GATE !!! \\
  // - check banned_hwids BEFORE the (more expensive) resolve_key call. lookup is a single indexed   - \\
  // - row and avoids paying the 30ms timing-floor on a banned HWID. surface the actual ban_reason   - \\
  // - + remaining-time so legitimate users (e.g. someone who got hit by a false positive) know what - \\
  // - happened instead of staring at a generic message and re-trying forever.                        - \\
  if (script_row?.project_id) {
    // - ban gate checks hwid_device (header, NOT the attacker-controllable pin) so a banned user can't - \\
    // - bypass the blacklist by sending a fresh body.h. - \\
    const __ban_row = await banned_hwid_check(script_row.project_id, hwid_device).catch(() => null)
    if (__ban_row) {
      const __reason_text = __ban_row.ban_reason ?? 'Tampering detected'
      let __duration_text: string
      if (__ban_row.ban_until == null) {
        __duration_text = 'Permanent'
      } else {
        const __remaining_s = __ban_row.ban_until - Math.floor(Date.now() / 1000)
        if (__remaining_s <= 0) {
          // - shouldn't reach here (banned_hwid_check filters expired) but defensive fallback - \\
          __duration_text = 'Expiring'
        } else if (__remaining_s < 60 * 60) {
          __duration_text = `${Math.max(1, Math.ceil(__remaining_s / 60))} Minute${__remaining_s < 120 ? '' : 's'}`
        } else if (__remaining_s < 24 * 60 * 60) {
          const __hours = Math.max(1, Math.ceil(__remaining_s / 3600))
          __duration_text = `${__hours} Hour${__hours === 1 ? '' : 's'}`
        } else {
          const __days = Math.max(1, Math.ceil(__remaining_s / 86400))
          __duration_text = `${__days} Day${__days === 1 ? '' : 's'}`
        }
      }
      // - same generic wording as the key_banned branch above. attacker can't tell whether the - \\
      // - ban hit HWID or key just from the kick text. real source stays in the audit log only.    - \\
      return v9.v9_user_kick('hwid_mismatch', opts, ip_hash,
        `You have been blacklisted. Reason: ${__reason_text}. Blacklisted for ${__duration_text}.`,
        { script_uuid, ban_source: __ban_row.source, ban_until: __ban_row.ban_until })
    }
  }

  // - O1+O2: hand resolve_key the script row already fetched at the top (skips its internal          - \\
  // - script_by_id), AND prefetch project settings IN PARALLEL with the resolve. key_row.project_id  - \\
  // - is always == script_row.project_id (the resolver scopes its user/unused lookup to              - \\
  // - script.project_id), so the settings read can key off script_row here and overlap the 30ms      - \\
  // - resolve timing-floor. script_row null (rare transient fetch fail) → no prefetch + resolve       - \\
  // - re-fetches internally (script_row ?? undefined preserves that second-chance).                   - \\
  const __settings_pid = script_row?.project_id ?? null
  const [resolved, __proj_settings_pre] = await Promise.all([
    resolve_key(k, script_uuid, hwid, script_row ?? undefined),
    __settings_pid
      ? projects_dal.project_settings_by_id(__settings_pid).catch(() => null)
      : Promise.resolve(null),
  ])

  if (!resolved) {

    // - FFA fallback: only when key truly doesn't exist AND script allows ffa_mode - \\
    if (script_row?.ffa_mode) {
      // - header was already required earlier in this function (kick on no fp), so by here we   - \\
      // - always have a real hashed hwid. legacy 'ffa' literal removed alongside body.h fallback. - \\
      const hwid_ffa   = hwid
      const session_id = crypto.randomUUID()
      const expires_at = Math.floor(Date.now() / 1000) + __auth_pre_session_ttl_s

      await session_store.session_create({
        session_id,
        script_uuid,
        key             : k,
        hwid            : hwid_ffa,
        key_id          : null,
        user_id         : null,
        project_id      : script_row.project_id,
        key_label       : 'ffa',
        expires_at,
        protocol_version: 'v9',
      })

      // - stash roblox username (data-only) so server-detected tampers later in the session lifecycle - \\
      // - can label the resulting banned_hwid row. non-fatal — username is purely for admin visibility. - \\
      // - also stash job_id (Roblox game.JobId) for inclusion in the FFA execution webhook payload at    - \\
      // - /v9/start time. empty string from Studio testing maps to falsy in the webhook formatter.        - \\
      const __job_id_ffa = typeof body.j === 'string' && body.j.length > 0 ? body.j : null
      // - always stash loader_version so /start's format-2 guard can tell whether this loader is new   - \\
      // - enough to decode a re-keyed body (audit C1 rollout). roblox_username / job_id stay optional.   - \\
      const __meta_patch_ffa: Record<string, unknown> = { loader_version: __loader_ver }
      if (__roblox_uname) __meta_patch_ffa.roblox_username = __roblox_uname
      if (__job_id_ffa)   __meta_patch_ffa.job_id          = __job_id_ffa
      await sessions_dal.session_set_metadata(session_id, script_row.project_id, __meta_patch_ffa).catch(() => {})

      if (Math.random() < 0.02) session_store.purge_expired().catch(() => {})

      // - issue the per-session envelope key the loader uses for /v9/start, /v9/heartbeat, etc. - \\
      const __session_env_key_ffa = derive_envelope_key(__bs_secret, session_id, 'session')

      // - operator testing-mode: FFA has no user_id (operator scope N/A) — matches only a marked script_id. - \\
      const __testing_ffa = await loader_testing.should_emit_testing({ discord_id: null, script_id: script_uuid, key_id: null })

      const ffa_payload: whitelist_init_response & { __envelope_key: string; __dev_mode: boolean } = {
        __status          : 'ok',
        __session_token   : session_id,
        __hwid            : hwid_ffa,
        __key_label       : 'ffa',
        __key_status      : 'active',
        __key_expire      : null,
        __total_executions: 0,
        __script_name     : script_row.name,
        __script_version  : script_row.version,
        __expires_at      : expires_at,
        __server_time     : Math.floor(Date.now() / 1000),
        __dev_consoles    : script_row.dev_consoles,
        __fast_mode       : script_row.fast_mode,
        __heartbeat       : script_row.heartbeat,
        __region          : __ip_country.toUpperCase(),
        __discord_id      : '',
        __discord_username: 'Unknown',
        // - LGS_* macro feeds. FFA users have no user_id → no note, not whitelisted, zero sessions. - \\
        // - LGS_ScriptExecutions still tracks the script-level counter though, since every FFA hit  - \\
        // - increments it the same as a whitelisted hit.                                              - \\
        __user_note        : '',
        __is_whitelisted   : false,
        __total_sessions   : 0,
        __script_executions: (script_row as { total_executions?: number }).total_executions ?? 0,
        __testing_mode     : __testing_ffa,
        __dev_mode         : false,   // - dev mode is operator-only; FFA has no operator discord → never dev - \\
        // - v9: per-session envelope key. NEVER logged. loader stores in upvalue + drops global ref. - \\
        __envelope_key    : __session_env_key_ffa,
      }

      exec_log.record_ok(__exec_ctx)
      if (__testing_ffa) {
        exec_log.record_test({ session_id, level: 'info', tag: 'init', message: `ffa init ok · script=${script_row.name} · hwid=${hwid_ffa.slice(0, 12)} · region=${__ip_country.toUpperCase()}` })
      }
      return v9.seal_v9_response(ffa_payload, k, envelope_key, hdrs)
    }

    return v9.v9_user_kick('key_invalid', opts, ip_hash,
      'Key Invalid, make sure you have entered the correct script key.',
      { script_uuid, version: body.v })
  }

  const key_row = resolved.result

  // - exec-log: discord resolved here (rides along the key lookup, no extra query) so the banned/  - \\
  // - expired/binding/cloned kicks below all log it — not just the success path at L585.            - \\
  __exec_ctx.discord_id = key_row.discord_id

  if (key_row.status === 'banned') {
    const __ban_reason = key_row.ban_reason ?? 'No reason provided'
    const __ban_days   = key_row.ban_until
      ? Math.max(1, Math.ceil((key_row.ban_until - Math.floor(Date.now() / 1000)) / 86400))
      : null
    const __ban_dur    = __ban_days !== null ? `${__ban_days} Day${__ban_days !== 1 ? 's' : ''}` : 'Permanent'
    // - generic "You have been blacklisted" wording — does NOT reveal whether the ban hit on the    - \\
    // - users row (key) or project_banned_hwids (HWID). attacker probing /init can't tell which     - \\
    // - credential to rotate to bypass the ban; both legitimate cases show the same message.         - \\
    return v9.v9_user_kick('key_banned', opts, ip_hash,
      `You have been blacklisted. Reason: ${__ban_reason}. Blacklisted for ${__ban_dur}.`,
      { key_id: key_row.id, script_uuid })
  }
  if (key_row.status === 'expired') {
    return v9.v9_user_kick('key_expired', opts, ip_hash,
      'Key Expired.',
      { key_id: key_row.id, script_uuid })
  }

  // - project settings drive the next 4 enforcement blocks (hwidless, hwid binding, cloned-keys,   - \\
  // - instance_limit). reuse the row prefetched in parallel with the resolve above; only the rare   - \\
  // - script_row-null path (no prefetch) falls back to a fetch keyed on the resolved project_id.    - \\
  const __settings = __settings_pid
    ? __proj_settings_pre
    : await projects_dal.project_settings_by_id(key_row.project_id).catch(() => null)

  // - hwidless: skip the bind/check entirely. anyone holding the key + the script's HMAC can run.  - \\
  // - we still keep the hashed `hwid` value flowing for audit + executor-fingerprint dedup, just    - \\
  // - don't enforce equality and never write a binding.                                              - \\
  const __hwidless = __settings?.hwidless === true

  // - HWID binding gate. v8 logic preserved, augmented with hwidless skip. - \\
  // - __binding_proven=true iff key already had a bound HWID AND it matches probed HWID. tamper - \\
  // - branch below requires this proof, otherwise stolen-key attacker could DoS the owner.       - \\
  let __binding_proven = false
  if (!__hwidless) {
    if (key_row.hwid === null) {
      // - first-use (just-redeemed key OR post-reset): no bind yet. don't write here — /v9/start  - \\
      // - will commit fingerprint AFTER the executor proves it sends the same header twice in a    - \\
      // - row (init + start). decouples detect (here) from save (start) so silent DB-write failure  - \\
      // - paths can't leave the user stuck with fingerprint=NULL forever.                            - \\
    } else if (key_row.hwid !== hwid) {
      // - dev diag: log both hashes + raw inputs so the user can see WHY the bind from a previous run - \\
      // - doesn't match the current attempt. NEVER ship this in production — leaks key fingerprint.    - \\
      if (process.env.NODE_ENV !== 'production') {
        console.log('[ - V9_INIT - ] hwid_mismatch debug:', JSON.stringify({
          bound_hwid : key_row.hwid,
          probe_hwid : hwid,
          raw_source : __pin ? 'pin:body.h' : (__exec_fp ? `header:${__exec_fp.header_name}` : 'none'),
          raw_value  : __pin ?? __exec_fp?.fingerprint ?? null,
          key_id     : key_row.id,
        }))
      }
      return v9.v9_user_kick('hwid_mismatch', opts, ip_hash,
        'HWID Mismatch, this key is bound to a different device.',
        { key_id: key_row.id, script_uuid, source: resolved.source,
          prev_hwid_hash: key_row.hwid, new_hwid_hash: hwid })
    } else {
      // - key.hwid was non-null AND matches probed hwid: binding proven, tamper signals trusted. - \\
      __binding_proven = true
    }
  }

  // !!! TAMPER-REPORT BRANCH (M-7 fix: moved after HWID binding verify) !!! \\
  // - require binding-proven before accepting loader-side tamper signal. without this, a stolen   - \\
  // - user_key let an attacker fire body.tamper=5 from any machine → 42h ban the owner.            - \\
  // - in hwidless mode or first-use (no prior binding), tamper signal is logged + ignored — loader - \\
  // - already exits on its end, so falling through to normal /init causes no client-side issue.     - \\
  if (typeof body.tamper === 'number' && (body.tamper === 4 || body.tamper === 5 || body.tamper === 6)) {
    if (__binding_proven) {
      const __tamper_code = body.tamper as 4 | 5 | 6
      // - type 6 = owner-initiated LGS_BLACKLIST: explicit owner decision → honour the JSON duration   - \\
      // - as-is (null = permanent) + use the owner's custom reason (body.tr). types 4/5 = automatic    - \\
      // - loader heuristics → 24h fallback when config returns null (a false auto-detect can't be     - \\
      // - trusted to escalate to permanent), config/auto reason.                                       - \\
      const __is_owner_bl = __tamper_code === 6
      const __ttl_s       = __is_owner_bl
        ? blacklist.tamper_ban_seconds(6)
        : (blacklist.tamper_ban_seconds(__tamper_code) ?? 24 * 60 * 60)
      const __reason_ovr  = __is_owner_bl && typeof body.tr === 'string' && body.tr.trim().length > 0
        ? body.tr.trim().slice(0, 200)
        : undefined
      return v9.v9_tamper_kick({
        type_code      : __tamper_code,
        opts,
        ip_hash,
        project_id     : key_row.project_id,
        ban_duration_s : __ttl_s,
        user_id        : resolved.user_id ?? null,
        hwid_hash      : hwid_device,   // - ban writes against the real device (header), not the pin - \\
        roblox_username: __safe_username(body.u),
        reason_override: __reason_ovr,
        meta           : { reported_via: __is_owner_bl ? 'owner_blacklist' : 'init', script_uuid, key_prefix: k.slice(0, 12) },
      })
    }
    audit.audit_log({
      event    : 'anomaly.detected',
      ip_hash,
      hwid,
      script_id: script_uuid,
      metadata : { kind: 'tamper_ignored', reason: __hwidless ? 'hwidless_mode' : 'binding_not_proven', tamper_code: body.tamper, key_prefix: k.slice(0, 12) },
    })
  }

  // - per-key concurrency gates. both checks require resolved.user_id (whitelist path); FFA already - \\
  // - returned earlier without a user_id so this block is a no-op for FFA.                          - \\
  if (resolved.user_id && __settings) {

    // - O3: the two per-key concurrency reads are independent —                                       - \\
    // -   allow_hwid_cloned_keys = false (default): key may only run on one physical machine at a time; - \\
    // -     reject if any currently-active session for this user comes from a different ip_hash.        - \\
    // -   instance_limit > 0: max concurrent active sessions per (user, project); reject when the count - \\
    // -     already meets the cap (heartbeat must be on for the count to drain on disconnect).          - \\
    // - fire whichever the settings enable TOGETHER so /init pays one RTT instead of two, then evaluate - \\
    // - the kicks in the original order (cloned-keys first, instance-limit second).                     - \\
    const __check_cloned   = !__settings.allow_hwid_cloned_keys
    const __check_instance = __settings.instance_limit > 0
    const [__other_ip, __active_count] = await Promise.all([
      __check_cloned
        ? sessions_dal.user_has_active_session_other_ip(resolved.user_id, key_row.project_id, ip_hash).catch(() => false)
        : Promise.resolve(false),
      __check_instance
        ? sessions_dal.sessions_active_count_by_user_project(resolved.user_id, key_row.project_id).catch(() => 0)
        : Promise.resolve(0),
    ])

    if (__check_cloned && __other_ip) {
      return v9.v9_user_kick('hwid_mismatch', opts, ip_hash,
        'This key is already in use on another device. Wait for the other session to end, or enable HWID cloned key sharing in your project settings.',
        { key_id: key_row.id, script_uuid, reason: 'cloned_keys_off' })
    }

    if (__check_instance && __active_count >= __settings.instance_limit) {
      return v9.v9_user_kick('key_invalid', opts, ip_hash,
        `Instance limit reached (${__active_count} / ${__settings.instance_limit}). Close one of your other sessions and try again.`,
        { key_id: key_row.id, script_uuid, reason: 'instance_limit', count: __active_count, limit: __settings.instance_limit })
    }

  }

  // - O4: kick off the Discord macro-feed read NOW so its RTT overlaps the session_create + metadata - \\
  // - writes below instead of running serially after them. awaited at the response-build consumption  - \\
  // - point. .catch here keeps it from floating-rejecting while in flight; the consumer handles null.  - \\
  const __macro_feed_p = resolved.user_id
    ? users_dal.user_macro_feed_by_id(resolved.user_id).catch(() => null)
    : Promise.resolve(null)

  // - create 30s pre-auth session + bind ip/hwid/executor on top-level columns (migration 034). - \\
  // - the binding is enforced on every subsequent v9 heartbeat — leaked session_id is portable    - \\
  // - to no other (ip, hwid) tuple.                                                                 - \\
  const session_id = crypto.randomUUID()
  const expires_at = Math.floor(Date.now() / 1000) + __auth_pre_session_ttl_s

  await session_store.session_create({
    session_id,
    script_uuid,
    key             : k,
    hwid,
    key_id          : null,
    user_id         : resolved.user_id ?? null,
    project_id      : key_row.project_id,
    key_label       : key_row.label,
    expires_at,
    protocol_version: 'v9',
  })

  // - back LGS_TotalSessions macro. whitelist-branch only; FFA has no user_id to attribute to. - \\
  // - fire-and-forget; counter drift on a failed write is acceptable.                           - \\
  if (resolved.user_id) {
    void users_dal.user_increment_total_sessions(resolved.user_id)
  }

  // - stash roblox username (data-only). same rationale as the FFA branch — server-detected tampers - \\
  // - that fire later (envelope sig, binding mismatch, bsdata verifier) read this back and pass to    - \\
  // - banned_hwid_add for admin visibility. job_id captured here flows into the whitelisted exec-log   - \\
  // - webhook payload at /v9/start time.                                                                - \\
  const __job_id_wl = typeof body.j === 'string' && body.j.length > 0 ? body.j : null
  // - always stash loader_version (audit C1 rollout) — see FFA branch. roblox_username / job_id optional. - \\
  const __meta_patch_wl: Record<string, unknown> = { loader_version: __loader_ver }
  if (__roblox_uname) __meta_patch_wl.roblox_username = __roblox_uname
  if (__job_id_wl)    __meta_patch_wl.job_id          = __job_id_wl
  await sessions_dal.session_set_metadata(session_id, key_row.project_id, __meta_patch_wl).catch(() => {})

  if (Math.random() < 0.02) session_store.purge_expired().catch(() => {})

  audit.audit_log({
    event    : 'auth.whitelist_init',
    ip_hash,
    key_id   : key_row.id,
    hwid,
    script_id: script_uuid,
    metadata : { result: 'ok', protocol: 'v9', version: body.v, session_id, place_id },
  })

  // - resolve Discord identity (non-fatal). first-exec JIT: when discord_username is null in DB,  - \\
  // - hit Discord once + write back so subsequent execs read from DB instantly. ~200-800ms latency - \\
  // - added only on the very first exec per user — every retry / re-exec is zero Discord cost.      - \\
  // - same fetch also feeds the LGS_Keynote macro (note) and LGS_TotalSessions counter — once we    - \\
  // - already have the users row in hand, surface its admin-editable note + total_sessions counter   - \\
  // - in the same shot instead of doing two round-trips.                                              - \\
  let __discord_id       = ''
  let __discord_username = 'Unknown'
  let __user_note        = ''
  let __total_sessions   = 0
  if (resolved.user_id) {
    try {
      const __user_row = await __macro_feed_p
      if (__user_row) {
        __discord_id     = __user_row.discord_id ?? ''
        __exec_ctx.discord_id = __user_row.discord_id ?? null
        __user_note      = __user_row.note ?? ''
        __total_sessions = (__user_row as { total_sessions?: number }).total_sessions ?? 0
        // - PERF: never block auth on the Discord profile resolve — it hits the Discord API on the very - \\
        // - first exec per user (~200-800ms). respond with the DB-cached username ("Unknown" only on    - \\
        // - that first exec, the real name on every exec after) and run the resolve/refresh/write-back  - \\
        // - in the BACKGROUND so the next exec reads it from DB. username is a display/macro feed —      - \\
        // - never an auth decision, so deferring it changes nothing security-relevant.                   - \\
        __discord_username = (__user_row as { discord_username?: string | null }).discord_username || 'Unknown'
        void resolve_or_fetch_discord_profile(__user_row).catch(() => {})

        // - deferred HWID-reset alert fire. when a previous reset stashed the cleared hash on the    - \\
        // - user row, this is the rebind that completes the loop: fire the alert webhook with BOTH   - \\
        // - hashes side-by-side, then wipe the flag so a flaky Discord edge doesn't re-fire on every  - \\
        // - subsequent exec. all errors swallowed; auth must never block on a webhook.                  - \\
        const __pending_old = __user_row.pending_reset_old_hwid ?? null
        if (__pending_old && key_row.hwid === null) {
          // - capture flag state first; clear BEFORE the await so a flaky webhook can't double-fire. - \\
          void users_dal.user_clear_pending_reset_log(__user_row.id)
          void (async () => {
            try {
              const __alert_url = await projects_dal.project_alert_logs_wh(key_row.project_id)
              if (!__alert_url) return
              await send_hwid_reset_alert_webhook(__alert_url, {
                cleared_hwid       : __pending_old,
                new_hwid           : hwid,
                total_resets       : (__user_row as { total_resets?: number }).total_resets ?? 0,
                discord_id         : __user_row.discord_id ?? null,
                executor           : typeof body.d === 'string' ? body.d : null,
                user_key           : __user_row.user_key,
                script_name        : script_row?.name ?? script_uuid,
                script_id          : script_uuid,
                fingerprint_inputs : {
                  country   : __ip_country.toUpperCase(),
                  executor  : typeof body.d === 'string' ? body.d : '',
                  ip        : ip_hash,
                  // - last-seen Roblox UID from the lifetime registry; '' → all-blank row. - \\
                  roblox_uid: ((__user_row as { roblox_uids?: string[] }).roblox_uids ?? []).at(-1) ?? '',
                },
              })
            } catch (e) { console.log('[ - V9_INIT - ] hwid_reset alert fire failed:', (e as Error).message) }
          })()
        }
      }
    } catch { /* non-fatal */ }
  }

  const __session_env_key = derive_envelope_key(__bs_secret, session_id, 'session')

  // - operator testing-mode: stream verbose flow when it's the operator's own session OR a marked script/key. - \\
  // - both reads are independent + cached (3s TTL); resolve together to save a serialized RTT on the   - \\
  // - cache-miss tick (matches the GET handler's Promise.all pattern).                                  - \\
  const [__testing_wl, __dev_cfg] = await Promise.all([
    loader_testing.should_emit_testing({ discord_id: __discord_id || null, script_id: script_uuid, key_id: key_row.id }),
    loader_dev.get_dev_config(),
  ])
  const __dev_wl = loader_dev.is_dev_session_allowed(__dev_cfg, { discord_id: __discord_id || null, script_id: script_uuid, key_id: key_row.id, roblox_id: __roblox_userid })

  const payload: whitelist_init_response & { __envelope_key: string; __dev_mode: boolean } = {
    __status          : 'ok',
    __session_token   : session_id,
    __hwid            : hwid,
    __key_label       : key_row.label,
    __key_status      : key_row.status,
    __key_expire      : key_row.key_expire,
    __total_executions: key_row.total_exec,
    __script_name     : key_row.script_name,
    __script_version  : key_row.script_version,
    __expires_at      : expires_at,
    __server_time     : Math.floor(Date.now() / 1000),
    __dev_consoles    : key_row.dev_consoles,
    __fast_mode       : key_row.fast_mode,
    __heartbeat       : key_row.heartbeat,
    __region          : __ip_country.toUpperCase(),
    __discord_id      : __discord_id,
    __discord_username: __discord_username,
    // - LGS_* macro feeds. is_whitelisted=true iff the key resolved from the users table (a real    - \\
    // - whitelisted user, not an unused_keys row that auto-claims). script_executions / total_sessions - \\
    // - read post-migration counters; `?? 0` keeps the controller safe pre-migration.                  - \\
    __user_note        : __user_note,
    __is_whitelisted   : resolved.source === 'users',
    __total_sessions   : __total_sessions,
    __script_executions: (script_row as { total_executions?: number } | null)?.total_executions ?? 0,
    __testing_mode     : __testing_wl,
    __dev_mode         : __dev_wl,
    // - v9: per-session envelope key. loader uses this for /v9/start onwards. NEVER logged. - \\
    __envelope_key    : __session_env_key,
  }

  exec_log.record_ok(__exec_ctx)
  if (__testing_wl) {
    exec_log.record_test({ session_id, discord_id: __discord_id || null, level: 'info', tag: 'init', message: `whitelist init ok · key=${key_row.label} · hwid=${hwid.slice(0, 12)} · region=${__ip_country.toUpperCase()}` })
  }
  return v9.seal_v9_response(payload, k, envelope_key, hdrs)

}
