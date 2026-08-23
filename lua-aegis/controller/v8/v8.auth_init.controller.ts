import { NextRequest, NextResponse }  from 'next/server'
import * as rate_limit               from '@core/security/rateLimit'
import * as middleware               from '@core/security/requestGuard'
import * as ak1                      from '@core/crypto/ak1'
import * as hash                     from '@core/crypto/hash'
import * as audit                    from '@core/logger/audit'
import * as session_store            from '@core/security/session_store'
import type { whitelist_init_response } from '@/models'
import * as projects_dal             from '@core/database/dal/projects'
import * as users_dal                from '@core/database/dal/users'
import * as sessions_dal             from '@core/database/dal/sessions'
import * as activity_dal             from '@core/database/dal/activity'
import * as execution_resets_dal     from '@core/database/dal/execution_resets'
import { resolve_key }               from '@core/auth/key_resolver'
import { resolve_or_fetch_discord_profile } from '@/controller/v3/discord/v3.discord_user.controller'
import { __auth_key_len,
         __auth_uuid_re,
         __auth_pre_session_ttl_s,
         __rl_auth_init }            from '@/lib/constants'
import * as env                      from '@/lib/env'
import { resolve_country }           from '@core/security/geo'

/**
 * @description GET /api/v8/auth/init — whitelist authentication init (step 1/2)
 *   Validates key + HWID binding, creates a 30s pre-auth session.
 *   Client must call /api/v8/auth/start/:session within TTL to confirm.
 *
 *   Query params:
 *     t — ak1_encrypt(json({ p: uuid|place_id, h: client_hwid, d: executor }), key)
 *     v — loader version string without dots (e.g. "100")
 *     k — raw user key (32 chars)
 *
 * @param {NextRequest} req
 * @returns {NextResponse} 200 ak1-encrypted whitelist_init_response | 400 | 403 | 429
 */
export async function handle_auth_init(req: NextRequest): Promise<NextResponse> {

  // - v8 kill-switch: force legacy init callers onto the v9 loader during phase-out. - \\
  if (process.env.LUA_AEGIS_V8_DISABLED === '1') {
    return new NextResponse('OUTDATED_LOADER', { status: 410, headers: { 'Content-Type': 'text/plain' } })
  }

  const ip   = middleware.get_client_ip(req)
  const rl   = rate_limit.check_rate_limit(`whitelist_init:${ip}`, __rl_auth_init.window_ms, __rl_auth_init.max)
  const hdrs = rate_limit.rate_limit_headers(__rl_auth_init.max, rl.remaining, rl.reset_ms)

  if (!rl.allowed) {
    return new NextResponse('! Too Many Requests, please wait before trying again.', { status: 429, headers: hdrs })
  }

  const url = req.nextUrl
  const t   = url.searchParams.get('t')
  const v   = url.searchParams.get('v')
  const k   = url.searchParams.get('k')

  // - all three params required - \\
  if (!t || !v || !k) {
    return new NextResponse('! auth error - 认证出问题了', { status: 400, headers: hdrs })
  }

  // - validate key length - \\
  if (k.length !== __auth_key_len) {
    return new NextResponse('! auth error - 认证出问题了', { status: 400, headers: hdrs })
  }

  // - validate version is numeric-only (no dots) - \\
  if (!/^\d{1,16}$/.test(v)) {
    return new NextResponse('! auth error - 认证出问题了', { status: 400, headers: hdrs })
  }

  // - decrypt t with user key → { p: uuid|place_id, h: client_hwid, d: executor } - \\
  const decrypted_t = ak1.ak1_decrypt(t, k)
  if (!decrypted_t) {
    return new NextResponse('! auth error - 认证出问题了', { status: 400, headers: hdrs })
  }

  let token_bundle: { p?: string; h?: string; d?: string; r?: string; j?: string }
  try   { token_bundle = JSON.parse(decrypted_t) }
  catch { return new NextResponse('! auth error - 认证出问题了', { status: 400, headers: hdrs }) }

  const { p: project_str, h: client_hwid, d: executor_label, r: client_region } = token_bundle
  // - j = Roblox game.JobId (server-instance UUID). stashed for FFA + whitelisted execution-log webhooks. - \\
  // - empty in Studio testing — server treats falsy as "unknown" in payload formatting.                   - \\
  const __job_id_init = typeof token_bundle.j === 'string' && token_bundle.j.length > 0 ? token_bundle.j : null

  if (!project_str || typeof project_str !== 'string') {
    return new NextResponse('! auth error - 认证出问题了', { status: 400, headers: hdrs })
  }

  // - split script_uuid and place_id — format: "<uuid>|<place_id>" - \\
  const pipe_idx = project_str.indexOf('|')
  if (pipe_idx === -1) {
    return new NextResponse('! auth error - 认证出问题了', { status: 400, headers: hdrs })
  }
  const script_uuid = project_str.slice(0, pipe_idx)
  const place_id    = project_str.slice(pipe_idx + 1)

  // - validate place_id is a non-empty numeric string - \\
  if (!/^\d{1,20}$/.test(place_id)) {
    return new NextResponse('! auth error - 认证出问题了', { status: 400, headers: hdrs })
  }

  // - validate decrypted UUID format - \\
  if (!__auth_uuid_re.test(script_uuid)) {
    return new NextResponse('! auth error - 认证出问题了', { status: 400, headers: hdrs })
  }

  // - client_hwid: must be 16-char alphanumeric, fallback '?' accepted but flagged - \\
  const raw_hwid = (typeof client_hwid === 'string' && /^[0-9a-v?]{1,32}$/.test(client_hwid))
    ? client_hwid
    : '?'

  // - region: client-reported (GetCountryRegionForPlayerAsync) preferred, IP fallback - \\
  const __iso2_re    = /^[A-Z]{2}$/
  const __ip_country = __iso2_re.test((client_region ?? '').toUpperCase())
    ? (client_region as string).toUpperCase()
    : await resolve_country(req)

  // - HWID source-of-truth: the executor-injected *-fingerprint header is what /start re-validates against, - \\
  // - so /init must bind the SAME source. fall back to the loader's `h` field only when no header arrives.  - \\
  // - the `h` field is sent inside the encrypted token so it's still useful as a tamper-evident backup.      - \\
  const __secret  = env.session_secret()
  const __exec_fp = middleware.get_executor_fingerprint(req)
  const __raw_for_hwid = __exec_fp?.fingerprint ?? raw_hwid
  const hwid     = await hash.hash_hwid(__raw_for_hwid, __secret)
  const ip_hash  = await hash.hash_ip(ip, __secret)

  const script_row = await projects_dal.script_by_id(script_uuid).catch(() => null)

  // - try whitelist resolution first; if a valid users/unused_keys row matches the key,           - \\
  // - run the whitelisted path EVEN when the script is ffa_mode so stats + bindings stay in sync. - \\
  // - FFA fallback only fires when the key truly doesn't exist on this project.                    - \\
  const resolved = await resolve_key(k, script_uuid, hwid)

  if (!resolved) {

    // - no key match → FFA fallback if the script allows it - \\
    if (script_row?.ffa_mode) {
      const hwid_ffa    = raw_hwid !== '?' ? hwid : 'ffa'
      const session_id  = crypto.randomUUID()
      const expires_at  = Math.floor(Date.now() / 1000) + __auth_pre_session_ttl_s

      // - FFA: no users row (no whitelist binding); project_id carried for analytics - \\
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
        protocol_version: 'v8',
      })

      // - stash job_id on session metadata for inclusion in the FFA execution webhook at /v8/start. - \\
      if (__job_id_init) {
        await sessions_dal.session_set_metadata(session_id, script_row.project_id, {
          job_id: __job_id_init,
        }).catch(() => {})
      }

      // - 2% of inits trigger background purge — fire-and-forget, never blocks response - \\
      if (Math.random() < 0.02) session_store.purge_expired().catch(() => {})

      console.log('[ - AUTH INIT - ] ffa session created:', session_id, '| script:', script_uuid)

      const enc             = new TextEncoder()
      const session_bytes   = enc.encode(session_id)
      const key_bytes_ffa   = enc.encode(k)
      const encoded_session = Buffer.from(
        session_bytes.map((b, i) => b ^ key_bytes_ffa[i % key_bytes_ffa.length]),
      ).toString('base64url')

      const __script_executions_ffa = await activity_dal.activity_exec_count_by_script(script_row.id)
      const ffa_payload: whitelist_init_response = {
        __status          : 'ok',
        __session_token   : encoded_session,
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
        // - FFA sessions are anonymous: no users row → no Discord link to surface to LGS macros - \\
        __discord_id      : '',
        __discord_username: 'Unknown',
        // - LGS_* macro feeds (v8 mirrors v9 shape). FFA = anonymous: no note, not whitelisted, - \\
        // - zero per-user sessions. script execution counter still tracks the script row.       - \\
        __user_note        : '',
        __is_whitelisted   : false,
        __total_sessions   : 0,
        __script_executions: __script_executions_ffa,
      }

      return new NextResponse(ak1.ak1_encrypt(JSON.stringify(ffa_payload), k), {
        status : 200,
        headers: { ...hdrs, 'Content-Type': 'text/plain; charset=utf-8' },
      })
    }

    audit.audit_log({
      event    : 'auth.whitelist_init',
      ip_hash,
      script_id: script_uuid,
      metadata : { result: 'key_invalid', version: v },
    })
    return new NextResponse('! Key Invalid, make sure you have entered the correct script key.', { status: 403, headers: hdrs })
  }

  const key_row = resolved.result

  if (key_row.status === 'banned') {
    audit.audit_log({
      event    : 'auth.whitelist_init',
      ip_hash,
      key_id   : key_row.id,
      script_id: script_uuid,
      metadata : { result: 'key_banned', version: v, place_id },
    })
    const __ban_reason = key_row.ban_reason ?? 'No reason provided'
    const __ban_days   = key_row.ban_until
      ? Math.max(1, Math.ceil((key_row.ban_until - Math.floor(Date.now() / 1000)) / 86400))
      : null
    const __ban_dur    = __ban_days !== null ? `${__ban_days} Day${__ban_days !== 1 ? 's' : ''}` : 'Permanent'
    return new NextResponse(`! Key Blacklisted, Reason: ${__ban_reason}. Blacklisted for ${__ban_dur}.`, { status: 403, headers: hdrs })
  }

  if (key_row.status === 'frozen') {
    return new NextResponse('! Key Frozen.', { status: 403, headers: hdrs })
  }

  if (key_row.status === 'expired') {
    return new NextResponse('! Key Expired.', { status: 403, headers: hdrs })
  }

  // - HWID binding: if no hwid bound → bind on the users row; if bound → verify match - \\
  if (key_row.hwid === null) {
    if (resolved.source === 'users' && resolved.user_id) {
      await users_dal.user_set_fingerprint(resolved.user_id, hwid).catch(() => {})
    }
    // - 'unused_keys' source: HWID is already bound inside resolve_key during claim - \\
  } else if (key_row.hwid !== hwid) {
    audit.audit_log({
      event    : 'auth.whitelist_init',
      ip_hash,
      key_id   : key_row.id,
      hwid,
      script_id: script_uuid,
      metadata : { result: 'hwid_mismatch', version: v, place_id, source: resolved.source },
    })
    return new NextResponse('! HWID Mismatch, this key is bound to a different device.', { status: 403, headers: hdrs })
  }

  // - create 30s pre-auth session — client must call /start within TTL - \\
  const session_id = crypto.randomUUID()
  const expires_at = Math.floor(Date.now() / 1000) + __auth_pre_session_ttl_s

  // - session_create with the resolved user_id (always non-null after a successful resolve_key on a non-FFA key) - \\
  await session_store.session_create({
    session_id,
    script_uuid,
    key             : k,
    hwid,
    key_id          : null,                                     // - sessions no longer hold a license_keys FK - \\
    user_id         : resolved.user_id ?? null,
    project_id      : key_row.project_id,
    key_label       : key_row.label,
    expires_at,
    protocol_version: 'v8',
  })

  // - back LGS_TotalSessions macro (v8 mirror). fire-and-forget; FFA path branched earlier so we - \\
  // - already know resolved.user_id is set when this line runs.                                    - \\
  if (resolved.user_id) {
    void users_dal.user_increment_total_sessions(resolved.user_id)
  }

  // - stash job_id on session metadata for inclusion in the whitelisted execution-log webhook at /v8/start. - \\
  if (__job_id_init) {
    await sessions_dal.session_set_metadata(session_id, key_row.project_id, {
      job_id: __job_id_init,
    }).catch(() => {})
  }

  // - 2% of inits trigger background purge — fire-and-forget, never blocks response - \\
  if (Math.random() < 0.02) session_store.purge_expired().catch(() => {})

  audit.audit_log({
    event    : 'auth.whitelist_init',
    ip_hash,
    key_id   : key_row.id,
    hwid,
    script_id: script_uuid,
    metadata : { result: 'ok', version: v, session_id, place_id },
  })

  // - XOR-encode session_id with key for transport security - \\
  const enc           = new TextEncoder()
  const session_bytes = enc.encode(session_id)
  const key_bytes_enc = enc.encode(k)
  const encoded_session = Buffer.from(
    session_bytes.map((b, i) => b ^ key_bytes_enc[i % key_bytes_enc.length]),
  ).toString('base64url')

  // - resolve Discord identity from the user row (by user_id from key_resolver). non-fatal: if   - \\
  // - the user row is missing or has no discord link, fall back to empty string + 'Unknown'. the  - \\
  // - loader's LGS_DiscordID / LGS_DiscordUsername macros expose these to user scripts.            - \\
  // - first-exec JIT: when the cached username column is null (e.g. row was just imported), call  - \\
  // - resolve_or_fetch_discord_profile to hit Discord once + write back to DB. adds ~200-800ms to  - \\
  // - the very first exec for that user; every subsequent exec reads from DB cache instantly.       - \\
  let __discord_id       = ''
  let __discord_username = 'Unknown'
  let __user_note        = ''
  let __total_sessions   = 0
  if (resolved.user_id) {
    try {
      const __user_row = await users_dal.user_macro_feed_by_id(resolved.user_id)
      if (__user_row) {
        __discord_id     = __user_row.discord_id ?? ''
        __user_note      = __user_row.note ?? ''
        __total_sessions = (__user_row as { total_sessions?: number }).total_sessions ?? 0
        const __profile  = await resolve_or_fetch_discord_profile(__user_row)
        if (__profile?.username) __discord_username = __profile.username
      }
    } catch { /* non-fatal */ }
  }

  const [__effective_user_executions, __effective_script_executions] = await Promise.all([
    resolved.user_id ? execution_resets_dal.execution_effective_user_count(resolved.user_id).catch(() => key_row.total_exec) : Promise.resolve(0),
    activity_dal.activity_exec_count_by_script(script_uuid),
  ])

  const payload: whitelist_init_response = {
    __status          : 'ok',
    __session_token   : encoded_session,
    __hwid            : hwid,
    __key_label       : key_row.label,
    __key_status      : key_row.status,
    __key_expire      : key_row.key_expire,
    __total_executions: __effective_user_executions,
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
    // - LGS_* macro feeds. is_whitelisted=true iff key resolved from users table (real claimed key). - \\
    // - script_executions / total_sessions read post-migration counters; `?? 0` keeps controller     - \\
    // - safe pre-migration. v8 shape matches v9 1:1.                                                  - \\
    __user_note        : __user_note,
    __is_whitelisted   : resolved.source === 'users',
    __total_sessions   : __total_sessions,
    __script_executions: __effective_script_executions,
  }

  // - AK1-encrypt full payload — proprietary cipher; client must decrypt with their key - \\
  const encrypted = ak1.ak1_encrypt(JSON.stringify(payload), k)

  return new NextResponse(encrypted, {
    status : 200,
    headers: { ...hdrs, 'Content-Type': 'text/plain; charset=utf-8' },
  })

}
