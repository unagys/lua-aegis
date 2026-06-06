import { NextRequest, NextResponse }                 from 'next/server'
import { createHash, randomBytes, timingSafeEqual }  from 'node:crypto'
import * as rate_limit                              from '@core/security/rateLimit'
import * as middleware                              from '@core/security/requestGuard'
import * as ak1                      from '@core/crypto/ak1'
import * as hash                     from '@core/crypto/hash'
import * as audit                    from '@core/logger/audit'
import * as session_store            from '@core/security/session_store'
import { consume_nonce }             from '@core/security/nonce_store'
import * as activity_dal             from '@core/database/dal/activity'
import * as users_dal                from '@core/database/dal/users'
import * as projects_dal             from '@core/database/dal/projects'
import * as sessions_dal             from '@core/database/dal/sessions'
import { send_ffa_exec_webhook,
         send_exec_log_webhook }     from '@core/webhooks/discord_exec_webhook'
import { derive_cdn_key,
         derive_ffa_cdn_key }        from '@core/crypto/derive_key'
import { __auth_uuid_re,
         __auth_ak1_alpha,
         __auth_active_session_ttl_s,
         __auth_ts_tolerance_s,
         __rl_auth_start }           from '@/lib/constants'
import * as env                      from '@/lib/env'

// - generic message for all auth failures — detail only in audit log - \\
const __ERR_AUTH = 'failed'

/**
 * @description plain text error — never JSON
 * @param {string} msg
 * @param {number} status
 * @returns {NextResponse}
 */
function _plain_err(msg: string, status: number): NextResponse {

  return new NextResponse(msg, {
    status,
    headers: { 'Content-Type': 'text/plain; charset=utf-8' },
  })

}

/**
 * @description compute deterministic session binding proof: nibble(xor(session_id, key))
 * @param {string} session_id - raw UUID
 * @param {string} key        - user license key
 * @returns {string} nibble-encoded signature string
 */
function _compute_sig(session_id: string, key: string): string {

  const enc = new TextEncoder()
  const sid = enc.encode(session_id)
  const k   = enc.encode(key)
  return Array.from(sid)
    .map((b, i) => {
      const xb = b ^ k[i % k.length]
      return __auth_ak1_alpha[(xb >>> 4) & 0xf] + __auth_ak1_alpha[xb & 0xf]
    })
    .join('')

}

/**
 * @description GET /api/v8/auth/start/[session] — whitelist authentication step 2/2
 *   Validates a pre-auth session via an AK1-encrypted proof-of-key payload.
 *   Returns 200 empty body on success; plain text (no JSON) on failure.
 *
 *   Path:  session — raw UUID decoded by client from /init __session_token
 *   Query: t       — ak1_encrypt({n, ts, s}, key)
 *            n  = nonce string (replay protection, min 16 chars)
 *            ts = client unix timestamp
 *            s  = nibble_encode(xor(session_id, key)) — session binding proof
 *   Header: {executor}-fingerprint — auto-injected by executor
 *
 * @param {NextRequest} req
 * @param {{ session: string }} params
 * @returns {NextResponse} 200 empty | plain text error
 */
export async function handle_auth_start(req: NextRequest, params: { session: string }): Promise<NextResponse> {

  // - v8 kill-switch: refuse legacy start activation once rollout moves users to v9. - \\
  if (process.env.LUA_AEGIS_V8_DISABLED === '1') {
    return new NextResponse('OUTDATED_LOADER', { status: 410, headers: { 'Content-Type': 'text/plain' } })
  }

  const ip   = middleware.get_client_ip(req)
  const rl   = rate_limit.check_rate_limit(`whitelist_start:${ip}`, __rl_auth_start.window_ms, __rl_auth_start.max)
  const hdrs = rate_limit.rate_limit_headers(__rl_auth_start.max, rl.remaining, rl.reset_ms)

  if (!rl.allowed) {
    return _plain_err('rate limit exceeded', 429)
  }

  const { session: session_id } = params
  const t                       = req.nextUrl.searchParams.get('t')
  const i                       = req.nextUrl.searchParams.get('i')

  if (!t) {
    return _plain_err(__ERR_AUTH, 400)
  }

  // - validate session_id is a well-formed UUID - \\
  if (!__auth_uuid_re.test(session_id)) {
    return _plain_err(__ERR_AUTH, 400)
  }

  // - look up pre-auth session to get stored key - \\
  const session = await session_store.session_get(session_id)
  if (!session) {
    return _plain_err(__ERR_AUTH, 401)
  }

  // - cross-protocol guard: v9-issued session rows are NEVER allowed through /v8/start. without   - \\
  // - this an attacker who leaked a user_key could call /v9/init legitimately, then activate the  - \\
  // - resulting session via /v8/start (which only validates AK1 + XOR-nibble + sd/va/vb verifiers - \\
  // - and skips v9's envelope HMAC entirely). 401 with a uniform error reveals nothing.            - \\
  if (session.protocol_version === 'v9') {
    return _plain_err(__ERR_AUTH, 401)
  }

  // - decrypt t with the stored session key - \\
  const raw = ak1.ak1_decrypt(t, session.key)
  if (!raw) {
    return _plain_err(__ERR_AUTH, 400)
  }

  let payload: { n?: unknown; ts?: unknown; s?: unknown; sd?: unknown; va?: unknown; vb?: unknown }
  try   { payload = JSON.parse(raw) }
  catch { return _plain_err(__ERR_AUTH, 400) }

  const { n, ts, s, sd, va, vb } = payload

  if (typeof n !== 'string' || typeof ts !== 'number' || typeof s !== 'string') {
    return _plain_err(__ERR_AUTH, 400)
  }

  // - timestamp freshness — reject stale or future requests - \\
  const now_s = Math.floor(Date.now() / 1000)
  if (Math.abs(now_s - ts) > __auth_ts_tolerance_s) {
    return _plain_err(__ERR_AUTH, 400)
  }

  // - replay protection. previously this was an in-memory Map per Lambda — across N serverless     - \\
  // - instances, the same nonce could be replayed N times within the ts tolerance window. now      - \\
  // - atomic check-and-set via Redis (SETNX EX) with PG auth_nonces fallback. ttl matches the      - \\
  // - timestamp window so the nonce stays reserved at least until honest replays have closed.       - \\
  if (!(await consume_nonce(n, 'start', __auth_ts_tolerance_s + 60))) {
    return _plain_err(__ERR_AUTH, 400)
  }

  // - ffa shortcut: skip hwid + verifier checks, use stable ffa cdn_key - \\
  if (session.key_label === 'ffa') {

    const __bootstrap_secret = env.req_secret('BOOTSTRAP_SECRET', 'lua-aegis-dev-bootstrap')
    const __secret_session   = env.session_secret()
    const ip_hash_ffa        = await hash.hash_ip(ip, __secret_session)

    const updated_ffa = await session_store.session_start(session_id, __auth_active_session_ttl_s)
    if (!updated_ffa) {
      return _plain_err(__ERR_AUTH, 401)
    }

    audit.audit_log({
      event    : 'auth.whitelist_start',
      ip_hash  : ip_hash_ffa,
      script_id: updated_ffa.script_uuid,
      metadata : { result: 'ok_ffa', session_id, executions: updated_ffa.executions },
    })

    const ffa_cdn_key  = derive_ffa_cdn_key(updated_ffa.script_uuid, __bootstrap_secret)
    // - issue ws_token now so the loader can immediately open the live channel.        - \\
    // - stashed on session.metadata.ws_token; the upgrade handshake validates by match. - \\
    const __ws_token_ffa = randomBytes(24).toString('base64url')
    const cdn_key_blob = ak1.ak1_encrypt(JSON.stringify({ k: ffa_cdn_key, w: __ws_token_ffa }), updated_ffa.key)

    // - decrypt session info from i= param if present - \\
    let session_info_ffa: Record<string, unknown> | null = null
    if (i) {
      const raw_si = ak1.ak1_decrypt(i, updated_ffa.key)
      if (raw_si) {
        try   { session_info_ffa = JSON.parse(raw_si) }
        catch { session_info_ffa = null }
      }
    }

    const __executor_ffa = typeof session_info_ffa?.executor === 'string' ? session_info_ffa.executor : null

    // - persist per-session context (executor, uid, place_id, device, region) into sessions.metadata. - \\
    // - so the dashboard can show real values instead of falling back to users.last_executor.          - \\
    // - ws_token MUST be persisted BEFORE the response returns: the loader receives ws_token in the    - \\
    // - response and immediately attempts WS upgrade; if the metadata write hasn't landed yet the      - \\
    // - upgrade handler reads `ws_token = null` and rejects with 403. await on the critical metadata   - \\
    // - write; activity_log_event below stays fire-and-forget because it doesn't gate any other call.   - \\
    try {
      await session_store.session_set_metadata(session_id, updated_ffa.project_id, {
        executor: __executor_ffa,
        uid     : session_info_ffa?.uid != null ? String(session_info_ffa.uid) : null,
        device  : typeof session_info_ffa?.device === 'string' ? session_info_ffa.device : null,
        region  : typeof session_info_ffa?.region === 'string' ? session_info_ffa.region : null,
        place_id: session_info_ffa?.pid != null ? String(session_info_ffa.pid) : null,
        ws_token: __ws_token_ffa,
      })
    } catch { /* non-fatal: WS just won't upgrade — loader falls back to HTTP heartbeat */ }

    // - record successful ffa execution - \\
    void activity_dal.activity_log_event({
      project_id: updated_ffa.project_id,
      script_id : updated_ffa.script_uuid,
      user_id   : null,
      key_id    : null,
      hwid_hash : updated_ffa.hwid,
      ip_hash   : ip_hash_ffa,
      executor  : __executor_ffa,
      device    : typeof session_info_ffa?.device === 'string' ? session_info_ffa.device : null,
      region    : typeof session_info_ffa?.region === 'string' ? session_info_ffa.region : null,
      place_id  : session_info_ffa?.pid != null ? String(session_info_ffa.pid) : null,
      metadata  : {
        session_id,
        ffa: true,
        uid: session_info_ffa?.uid ?? null,
      },
    })

    // - back LGS_ScriptExecutions macro (v8 mirror). fire-and-forget. - \\
    void projects_dal.script_increment_total_executions(updated_ffa.script_uuid)

    // - fire exec webhook — fire-and-forget, never blocks response - \\
    if (updated_ffa.project_id) {
      void (async () => {
        try {
          const [wh_url, script_row] = await Promise.all([
            projects_dal.project_exec_logs_wh(updated_ffa.project_id!),
            projects_dal.script_by_id(updated_ffa.script_uuid),
          ])
          if (wh_url) {
            // - job_id stashed at /v8/init from token_bundle.j (Roblox game.JobId). - \\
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
        } catch { /* webhook errors must never surface to the client */ }
      })()
    }

    return new NextResponse(cdn_key_blob, {
      status : 200,
      headers: {
        ...hdrs,
        'Content-Type' : 'text/plain; charset=utf-8',
        'Cache-Control': 'no-store',
      },
    })

  }

  // - verify session binding proof. constant-time compare so an attacker can't byte-walk the - \\
  // - signature via timing analysis. timingSafeEqual throws on length mismatch — the length    - \\
  // - check is non-leaky here (both are deterministic short strings of the same shape).         - \\
  const expected_sig = _compute_sig(session_id, session.key)
  const __sig_a      = Buffer.from(s,            'utf8')
  const __sig_b      = Buffer.from(expected_sig, 'utf8')
  const __sig_ok     = __sig_a.length === __sig_b.length && timingSafeEqual(__sig_a, __sig_b)
  if (!__sig_ok) {
    const __secret = env.session_secret()
    const ip_hash  = await hash.hash_ip(ip, __secret)
    audit.audit_log({
      event   : 'auth.whitelist_start',
      ip_hash,
      key_id  : session.key_id ?? undefined,
      metadata: { result: 'sig_mismatch', session_id },
    })
    return _plain_err(__ERR_AUTH, 403)
  }

  // - verify HWID from executor fingerprint header.                                                  - \\
  // - production: every supported executor (Synapse, MacSploit, etc) auto-injects a *-fingerprint     - \\
  // - header. dev mode: test executors (e.g. Potassium) don't, so we trust the hwid the client        - \\
  // - already proved at /init. NEVER relax this in production — it would let any client claim any HWID. - \\
  const fp           = middleware.get_executor_fingerprint(req)
  const __dev_mode   = process.env.NODE_ENV !== 'production'
  const __secret     = env.session_secret()
  const ip_hash      = await hash.hash_ip(ip, __secret)

  if (!fp) {
    if (!__dev_mode) {
      return _plain_err(__ERR_AUTH, 403)
    }
  } else {
    const client_hwid = await hash.hash_hwid(fp.fingerprint, __secret)
    if (session.hwid !== client_hwid) {
      audit.audit_log({
        event   : 'auth.whitelist_start',
        ip_hash,
        key_id  : session.key_id ?? undefined,
        hwid    : client_hwid,
        metadata: { result: 'hwid_mismatch', session_id },
      })
      return _plain_err(__ERR_AUTH, 403)
    }
  }

  // - mark session started, extend TTL - \\
  const updated = await session_store.session_start(session_id, __auth_active_session_ttl_s)
  if (!updated) {
    return _plain_err(__ERR_AUTH, 401)
  }

  audit.audit_log({
    event    : 'auth.whitelist_start',
    ip_hash,
    key_id   : updated.key_id ?? undefined,
    hwid     : updated.hwid,
    script_id: updated.script_uuid,
    metadata : { result: 'ok', session_id, executions: updated.executions },
  })

  // - derive cdn_key from bsdata verifiers included in auth_token - \\
  const __bootstrap_secret = env.req_secret('BOOTSTRAP_SECRET', 'lua-aegis-dev-bootstrap')

  if (
    typeof sd !== 'number' ||
    typeof va !== 'number' ||
    typeof vb !== 'number'
  ) {
    return _plain_err(__ERR_AUTH, 400)
  }

  // - re-validate verifiers to confirm bootstrap is genuine - \\
  const md5_hex    = createHash('md5').update(__bootstrap_secret + (sd >>> 0)).digest('hex')
  const expected_a = (parseInt(md5_hex.slice(0,  8), 16)) >>> 0
  const expected_b = (parseInt(md5_hex.slice(8, 16), 16)) >>> 0

  if (expected_a !== (va >>> 0) || expected_b !== (vb >>> 0)) {
    return _plain_err(__ERR_AUTH, 403)
  }

  // - cdn_key MUST match what /api/v8/pl used to encrypt the cdn blob.                                  - \\
  // - preload picks ffa_cdn_key vs cdn_key based on script_row.ffa_mode (see v8.preload.controller.ts), - \\
  // - so a whitelisted execution against an ffa_mode script needs the FFA-derived key here too.         - \\
  const __script = await projects_dal.script_by_id(updated.script_uuid).catch(() => null)
  const cdn_key       = __script?.ffa_mode
    ? derive_ffa_cdn_key(updated.script_uuid, __bootstrap_secret)
    : derive_cdn_key(sd >>> 0, va >>> 0, vb >>> 0, __bootstrap_secret)
  // - issue ws_token now so the loader can immediately open the live channel.        - \\
  // - stashed on session.metadata.ws_token; the upgrade handshake validates by match. - \\
  const __ws_token   = randomBytes(24).toString('base64url')
  const cdn_key_blob = ak1.ak1_encrypt(JSON.stringify({ k: cdn_key, w: __ws_token }), updated.key)

  // - decrypt session info from i= param if present - \\
  let session_info: Record<string, unknown> | null = null
  if (i) {
    const raw_si = ak1.ak1_decrypt(i, updated.key)
    if (raw_si) {
      try   { session_info = JSON.parse(raw_si) }
      catch { session_info = null }
    }
  }

  // - back LGS_ScriptExecutions macro (v8 mirror, whitelist branch). fire-and-forget. - \\
  void projects_dal.script_increment_total_executions(updated.script_uuid)

  // - bump users.total_execs + last_seen_at; non-fatal so logging never blocks exec - \\
  if (updated.user_id) {
    void users_dal.user_increment_exec(updated.user_id)

    // - stamp last_executor / last_place_id on the users row from this exec's session_info. - \\
    // - the increment RPC doesn't touch these columns; without this call they stay NULL.    - \\
    void users_dal.user_set_last_exec(updated.user_id, {
      executor: typeof session_info?.executor === 'string' ? session_info.executor : null,
      place_id: session_info?.pid != null ? String(session_info.pid) : null,
    })

    // - lifetime distinct-Roblox-account registry. survives sessions/activity retention so the - \\
    // - dashboard's total_roblox_accounts doesn't regress when older rows get purged.            - \\
    const __rbx_uid = session_info?.uid != null ? String(session_info.uid) : ''
    if (__rbx_uid) void users_dal.user_track_roblox_uid(updated.user_id, __rbx_uid)
  }

  // - persist per-session context (executor, uid, place_id, device, region) into sessions.metadata. - \\
  // - so the dashboard can show real values instead of falling back to users.last_executor.          - \\
  // - ws_token MUST be persisted BEFORE the response returns: the loader receives ws_token in the    - \\
  // - response and immediately attempts WS upgrade; if the metadata write hasn't landed yet the      - \\
  // - upgrade handler reads `ws_token = null` and rejects with 403. await on the critical metadata   - \\
  // - write; activity_log_event below stays fire-and-forget because it doesn't gate any other call.   - \\
  try {
    await session_store.session_set_metadata(session_id, updated.project_id, {
      executor: typeof session_info?.executor === 'string' ? session_info.executor : null,
      uid     : session_info?.uid != null ? String(session_info.uid) : null,
      device  : typeof session_info?.device   === 'string' ? session_info.device   : null,
      region  : typeof session_info?.region   === 'string' ? session_info.region   : null,
      place_id: session_info?.pid != null ? String(session_info.pid) : null,
      ws_token: __ws_token,
    })
  } catch { /* non-fatal: WS just won't upgrade — loader falls back to HTTP heartbeat */ }

  // - record successful execution — session passed all checks, script will now run - \\
  void activity_dal.activity_log_event({
    project_id: updated.project_id,
    script_id : updated.script_uuid,
    user_id   : updated.user_id,
    key_id    : updated.key_id,
    hwid_hash : updated.hwid,
    ip_hash,
    executor  : typeof session_info?.executor === 'string' ? session_info.executor : null,
    device    : typeof session_info?.device   === 'string' ? session_info.device   : null,
    region    : typeof session_info?.region   === 'string' ? session_info.region   : null,
    place_id  : session_info?.pid != null ? String(session_info.pid) : null,
    metadata  : {
      session_id,
      uid: session_info?.uid ?? null,
    },
  })

  // - whitelisted execution-log webhook (v8 parity with v9). fire-and-forget: 5 DB lookups all run    - \\
  // - off the response path. errors are swallowed — webhooks must never surface to the loader.        - \\
  // - displayed total_executions = user_row.total_executions + 1: the increment above is fire-and-    - \\
  // - forget so user_row hasn't been re-read post-increment; +1 reflects this just-fired execution.   - \\
  if (updated.user_id && updated.project_id) {
    const __user_id_wl    = updated.user_id
    const __project_id_wl = updated.project_id
    const __script_uuid   = updated.script_uuid
    const __hwid_wl       = updated.hwid
    const __executor_wl   = typeof session_info?.executor === 'string' ? session_info.executor : null
    const __region_wl     = typeof session_info?.region   === 'string' ? session_info.region   : ''
    const __uid_wl        = session_info?.uid != null ? String(session_info.uid) : ''
    void (async () => {
      try {
        const [wh_url, script_row, user_row, active_sessions, account_counts] = await Promise.all([
          projects_dal.project_exec_logs_wh(__project_id_wl),
          projects_dal.script_by_id(__script_uuid),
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
          executor           : __executor_wl,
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
            country   : __region_wl,
            executor  : __executor_wl ?? '',
            ip        : ip_hash,
            roblox_uid: __uid_wl,
          },
        })
      } catch { /* webhook errors must never surface */ }
    })()
  }

  return new NextResponse(cdn_key_blob, {
    status : 200,
    headers: {
      ...hdrs,
      'Content-Type' : 'text/plain; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  })

}
