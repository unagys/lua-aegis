import { NextRequest, NextResponse } from 'next/server'
import { createHash, createHmac, randomBytes } from 'node:crypto'
import * as middleware                from '@core/security/requestGuard'
import * as ak1                       from '@core/crypto/ak1'
import * as hash                      from '@core/crypto/hash'
import * as audit                     from '@core/logger/audit'
import * as session_store             from '@core/security/session_store'
import * as sessions_dal              from '@core/database/dal/sessions'
import * as projects_dal              from '@core/database/dal/projects'
import { derive_cdn_key,
         derive_ffa_cdn_key,
         derive_inner_key,
         derive_rekey_key,
         derive_weave_key }           from '@core/crypto/derive_key'
import { derive_envelope_key }        from '@core/crypto/envelope'
import { _derive_cdn_marker }         from '@core/loader/wrap_script'
import { get_script_file_cached }     from '@core/storage/r2'
import { consume_resume_token }       from '@core/security/resume_token'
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

const __NO_CACHE_HEADERS = {
  'Cache-Control'                : 'no-store, private',
  'CDN-Cache-Control'            : 'no-store',
  'Cloudflare-CDN-Cache-Control' : 'no-store',
} as const

// - benign fallback sentinel. the loader treats ANY /rs error EXCEPT `! Undefined` as "fall back to a   - \\
// - fresh run", so this just has to be a clean non-'Undefined' token. `! Rf` keeps server logs legible.  - \\
const __FALLBACK_BODY = '! Rf'

function __fallback(hdrs: Record<string, string>): NextResponse {
  return new NextResponse(__FALLBACK_BODY, {
    status : 200,
    headers: { ...hdrs, ...__NO_CACHE_HEADERS, 'Content-Type': 'text/plain; charset=utf-8' },
  })
}

function __fmt1_rekey_enabled(): boolean {
  return process.env.LUA_AEGIS_FMT1_REKEY === '1'
}

// - per-session re-key of the script CORE. MIRRORS v9.auth_start.controller.__rekey_core — keep in sync. - \\
// - returns the AK1-b64 reblob under rk (HWID-bound, recomputed by the loader, never transmitted), or    - \\
// - null for format-1 without the rekey flag (caller falls back to the legacy cdn_key path).             - \\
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
    if (!script_row.obf_build) return null
    let core: string
    try   { core = await get_script_file_cached(script_row.obfuscated_file_path) }
    catch { return null }
    user_obf = ak1.ak1_decrypt_b64(core, derive_inner_key(script_row.id, script_row.obf_build, bs_secret))
  } else {
    if (!__fmt1_rekey_enabled()) return null
    try   { user_obf = await get_script_file_cached(script_row.obfuscated_file_path) }
    catch { return null }
  }
  if (!user_obf) return null

  const session_env_key = derive_envelope_key(bs_secret, session_id, 'session')
  const rk              = derive_rekey_key(session_env_key, session_hwid)
  return ak1.ak1_encrypt_b64(user_obf, rk)

}

// - per-session weave key `g`. MIRRORS v9.auth_start.controller.__weave_field — keep in sync. - \\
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

// - /rs request body — same bsdata verifiers as /start (so cdn_key derivation matches the fresh loader's - \\
// - re-rendered bootstrap) PLUS the resume token + live HWID pin.                                          - \\
interface v9_rs_body {
  rt : string             // - 64-hex single-use resume token from /rt                                  - \\
  sd : number             // - bsdata seed (this run's freshly-rendered bootstrap)                       - \\
  va : number             // - verifier_a                                                                - \\
  vb : number             // - verifier_b                                                                - \\
  h ?: string             // - canonical __hwid pin (64-hex), measured on the rejoining device           - \\
}

/**
 * @description GET /api/v9/auth/rs — resume a session after a teleport-rejoin without minting a new one.
 *   wire: ?t=<ak1(master-envelope({rt,sd,va,vb,h?}))>&k=<user_key>. validates the resume token, re-checks
 *   the live device against the session binding, refreshes the TTL (NOT session_start — no counter bump),
 *   and returns AK1+master-envelope-wrapped { k, w, m, ek, sid, s?, g? }. HWID mismatch → `! Undefined`.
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

  const session = await session_store.session_get(session_id)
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

  // - resolve the live device HWID (pin-or-header, mirrors /start) and check it against the binding the  - \\
  // - original /start committed. MISMATCH = the resume token is being used from a different machine →     - \\
  // - kick with an opaque `! Undefined` (no reason leaked). 'ip_changed' is benign roaming → accept.      - \\
  const __pin = (typeof body.h === 'string' && /^[0-9a-f]{64}$/.test(body.h)) ? body.h : null
  const fp    = middleware.get_executor_fingerprint(req)
  const client_hwid = __pin ?? (fp ? await hash.hash_hwid(fp.fingerprint, __sec) : session.hwid)

  if (session.project_id) {
    const __bind = await sessions_dal.session_check_binding(session_id, session.project_id, { ip_hash, hwid_hash: client_hwid }).catch(() => 'not_found' as const)
    if (__bind === 'mismatch') {
      return v9.v9_user_kick('hwid_mismatch', __opts, ip_hash, 'Undefined',
        { session_id, reason: 'resume_hwid_mismatch', prev_hwid_hash: session.hwid, new_hwid_hash: client_hwid })
    }
    if (__bind === 'unbound' || __bind === 'not_found') return __fallback(hdrs)
  }

  // - extend the SAME session's TTL — NOT session_start (that flips started/executions). no counter bump. - \\
  const updated = await session_store.session_refresh(session_id, __auth_active_session_ttl_s, true)
  if (!updated) return __fallback(hdrs)

  const __script = await projects_dal.script_by_id(updated.script_uuid).catch(() => null)

  const cdn_key = __script?.ffa_mode
    ? derive_ffa_cdn_key(updated.script_uuid, __bs_secret, __script?.obf_build ?? null)
    : derive_cdn_key(body.sd >>> 0, body.va >>> 0, body.vb >>> 0, __bs_secret)

  const __reblob   = await __rekey_core(__script, session_id, updated.hwid, __bs_secret)
  const __weave_g  = __weave_field(__script, session_id, updated.hwid, __bs_secret)
  const __ws_token = randomBytes(24).toString('base64url')
  const __marker   = _derive_cdn_marker(cdn_key, updated.script_uuid, __bs_secret)
  // - ek: the per-session envelope key, so the resumed loader can sign its heartbeats. derived (not a    - \\
  // - secret beyond the session) — delivered inside the AK1+envelope sealed body, never on the queue.    - \\
  const __ek = derive_envelope_key(__bs_secret, session_id, 'session')

  // - refresh ws_token (the old socket died with the pre-teleport VM). critical write — await it. - \\
  try {
    await session_store.session_set_metadata(session_id, updated.project_id, { ws_token: __ws_token })
  } catch { /* non-fatal — loader falls back to HTTP heartbeat */ }

  audit.audit_log({
    event    : 'auth.whitelist_start',
    ip_hash,
    script_id: updated.script_uuid,
    hwid     : client_hwid,
    metadata : { result: 'ok_resume', protocol: 'v9', session_id, executions: updated.executions },
  })

  const __body: Record<string, unknown> = { k: cdn_key, w: __ws_token, m: __marker, ek: __ek, sid: session_id }
  if (__reblob)  __body.s = __reblob
  if (__weave_g) __body.g = __weave_g
  if (__script?.obf_weave && __script?.weave_local_uw) __body.wpl = false

  // - inline seal (NOT the trailer variant): the loader opens /rs via _bs_init_get which does not split  - \\
  // - a '\n' trailer. master envelope key so the fresh VM (which lacks the session key) can open it.      - \\
  return v9.seal_v9_response(__body, k, envelope_key, hdrs)

}
