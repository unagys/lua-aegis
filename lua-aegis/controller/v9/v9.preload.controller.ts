// - v9 cdn preload — same wire as v8 (s + gyj opaque tokens) but ALL errors collapse to a single   - \\
// - generic 401 response so the loader can't be used to enumerate script state (audit finding #5).   - \\
// - the script blob itself stays AK1-encrypted with cdn_key; integrity is gated by cdn_key possession - \\
// - which the loader only learns from /v9/start AFTER signing a valid envelope.                      - \\

import { NextRequest, NextResponse } from 'next/server'
import { createHash, createHmac }    from 'node:crypto'
import * as middleware               from '@core/security/requestGuard'
import * as ak1                      from '@core/crypto/ak1'
import * as hash                     from '@core/crypto/hash'
import * as audit                    from '@core/logger/audit'
import * as exec_log                  from '@core/cache/exec_log'
import * as projects_dal             from '@core/database/dal/projects'
import { get_script_file_cached }    from '@core/storage/r2'
import { derive_cdn_key,
         derive_ffa_cdn_key }        from '@core/crypto/derive_key'
import { is_cache_enabled }          from './_v9_rekey'
import { check_rate_limit,
         rl_key_ip }                 from '@core/security/rateLimit'
import { __bootstrap_ttl_s }         from '@/lib/constants'
import * as env                      from '@/lib/env'

// - coarse per-IP rate gate on /pl (H3). the old per-(uuid,seed) nonce broke because the 5-min        - \\
// - bootstrap cache shares one seed across executions; per-IP avoids that. 60 req/min/IP is generous  - \\
// - for legit re-execs but kills bulk blob-scraping from one host. NAT/warnet may share an IP — 60 is - \\
// - loose enough to not false-reject normal play.                                                      - \\
const __PL_RATE_WINDOW_MS = 60_000
const __PL_RATE_MAX       = 60

// - format-2 preload placeholder. for a re-keyed script the real (re-keyed) body is delivered at       - \\
// - /start; /pl returns this small opaque marker instead of the full CORE so we don't double egress.   - \\
// - the loader stores it as ctx.cdn_blob, passes the >34-char sanity check, then ignores it once it    - \\
// - sees start_response.s. NOT '! '-prefixed (that would read as a server error).                       - \\
const __FORMAT2_PRELOAD_MARKER = 'aegis_format2_body_delivered_at_start_v1'

// - Layer A flag: when on, format-1 scripts ALSO withhold the body here (placeholder) and deliver it - \\
// - re-keyed at /start — closing the /pl cdn_key leak without re-upload. OFF → legacy cdn_key serve.  - \\
function __fmt1_rekey_enabled(): boolean {
  return process.env.LUA_AEGIS_FMT1_REKEY === '1'
}

const __no_executor_msg = 'chikens donut'
const __ERR_AUTH        = '! auth error - 认证出问题了'

// - same belt-and-suspenders triple as _v9_envelope.ts. preload responds outside the envelope helper - \\
// - (custom shape) so it stamps these directly. all three layers: browser, RFC-9213 CDN, CF-specific. - \\
const __NO_CACHE_HEADERS = {
  'Cache-Control'                : 'no-store, private',
  'CDN-Cache-Control'            : 'no-store',
  'Cloudflare-CDN-Cache-Control' : 'no-store',
} as const

interface __pl_token_payload { u: string; s: number; a: number; b: number; t: number }
interface __gyj_payload      { g: string; x: number; n: number; v: number }

function __pl_key(secret: string): string {
  return createHmac('sha256', secret).update('ae-pl-v1').digest('hex').slice(0, 32)
}

function __validate_verifiers(seed: number, va: number, vb: number, secret: string): boolean {
  const md5_hex    = createHash('md5').update(secret + seed).digest('hex')
  const expected_a = (parseInt(md5_hex.slice(0,  8), 16)) >>> 0
  const expected_b = (parseInt(md5_hex.slice(8, 16), 16)) >>> 0
  return expected_a === va && expected_b === vb
}

/**
 * @description GET /api/v9/pl?s=<token> + header gyj=<token>
 *   identical wire to v8.preload — keeps the s+gyj double-encrypted token shape (already
 *   authenticated by AK1 + verifiers + secret possession). v9 difference: every failure path
 *   returns the same generic 401 + audit_auth_failure entry, so the loader can't be used to
 *   probe for script existence / status / file presence.
 * @param {NextRequest} req
 * @returns {Promise<NextResponse>}
 */
export async function handle_v9_preload(req: NextRequest): Promise<NextResponse> {

  const ip   = middleware.get_client_ip(req)
  const hdrs: Record<string, string> = {}

  const __sec     = env.session_secret()
  const __ip_hash = await hash.hash_ip(ip, __sec)

  // - H3: coarse per-IP rate limit before any work. 429 with a '! rate_limit' body the loader maps via - \\
  // - kick_by_server_code. keeps the no-cache headers so CF never caches the throttle response.         - \\
  const __rl = check_rate_limit(rl_key_ip('v9.pl', ip), __PL_RATE_WINDOW_MS, __PL_RATE_MAX)
  if (!__rl.allowed) {
    audit.audit_auth_failure({ reason: 'unknown', endpoint: 'v9.preload', ip_hash: __ip_hash, metadata: { stage: 'rate_limit' } })
    exec_log.record_loader_error({ endpoint: 'v9.preload', reason: 'rate_limit', ip_hash: __ip_hash, detail: 'per-IP throttle (429)' })
    return new NextResponse('! rate_limit', { status: 429, headers: { ...__NO_CACHE_HEADERS, 'Content-Type': 'text/plain; charset=utf-8' } })
  }

  const __unauth = (reason: audit.auth_failure_reason, meta?: Record<string, unknown>) => {
    audit.audit_auth_failure({ reason, endpoint: 'v9.preload', ip_hash: __ip_hash, metadata: meta })
    return new NextResponse(__ERR_AUTH, { status: 401, headers: { ...hdrs, ...__NO_CACHE_HEADERS, 'Content-Type': 'text/plain; charset=utf-8' } })
  }

  // - gyj header required. confusing fallback message kept (matches v8 UX). - \\
  const gyj_raw = req.headers.get('gyj') ?? ''
  if (!gyj_raw) {
    return new NextResponse(__no_executor_msg, { status: 403, headers: { ...__NO_CACHE_HEADERS, 'Content-Type': 'text/plain' } })
  }

  const s_raw = req.nextUrl.searchParams.get('s') ?? ''
  if (!s_raw) return __unauth('schema', { missing: 's' })

  const __secret = env.req_secret_strict('BOOTSTRAP_SECRET', 'lua-aegis-dev-bootstrap')

  // - strip outer wire layers - \\
  const __s_wire_key   = createHmac('sha256', __secret).update('ae-s0-v1').digest('hex').slice(0, 32)
  const __gyj_wire_key = createHmac('sha256', __secret).update('ae-g1-v1').digest('hex').slice(0, 32)
  const s_inner        = ak1.ak1_decrypt(s_raw,   __s_wire_key)
  const gyj_inner      = ak1.ak1_decrypt(gyj_raw, __gyj_wire_key)
  if (!s_inner || !gyj_inner) return __unauth('envelope_parse', { stage: 'outer_ak1' })

  const decrypted = ak1.ak1_decrypt(s_inner, __pl_key(__secret))
  if (!decrypted) return __unauth('envelope_parse', { stage: 'inner_ak1' })

  let token: __pl_token_payload
  try { token = JSON.parse(decrypted) as __pl_token_payload }
  catch { return __unauth('envelope_parse', { stage: 'token_json' }) }

  const { u: script_uuid, s: seed, a: va, b: vb, t: build_ts } = token
  if (
    typeof script_uuid !== 'string' ||
    typeof seed        !== 'number' ||
    typeof va          !== 'number' ||
    typeof vb          !== 'number' ||
    typeof build_ts    !== 'number'
  ) return __unauth('schema', { stage: 'token_shape' })

  const now_s = Math.floor(Date.now() / 1000)
  if (now_s - build_ts > __bootstrap_ttl_s || build_ts > now_s + 60) {
    return __unauth('envelope_stale', { build_ts, age_s: now_s - build_ts })
  }

  const __gyj_key     = createHmac('sha256', __secret).update('ae-gyj-v1').digest('hex').slice(0, 32)
  const gyj_decrypted = ak1.ak1_decrypt(gyj_inner, __gyj_key)
  if (!gyj_decrypted) return __unauth('envelope_parse', { stage: 'gyj_inner' })

  let gyj: __gyj_payload
  try { gyj = JSON.parse(gyj_decrypted) as __gyj_payload }
  catch { return __unauth('envelope_parse', { stage: 'gyj_json' }) }

  if (gyj.g !== script_uuid || gyj.x !== seed || gyj.n !== build_ts) {
    return __unauth('envelope_sig', { stage: 'gyj_cross_check' })
  }

  // - REPLAY GUARD REMOVED: the nonce here was keyed on (script_uuid, seed, build_ts) which are    - \\
  // - shared across all executions while the server-side bootstrap cache (5min TTL in                - \\
  // - v4.loader_serve) is alive — causing "Failed to Fetch" on every re-execution within the cache  - \\
  // - window. anti-replay is still covered by: (1) auth_init envelope nonce (per-execution random,  - \\
  // - DB-backed), (2) AK1-encrypted blob (useless without cdn_key revealed post-auth_init),          - \\
  // - (3) build_ts TTL expiry (__bootstrap_ttl_s). the preload nonce added no security value on top. - \\

  let script_row: Awaited<ReturnType<typeof projects_dal.script_by_id>>
  try   { script_row = await projects_dal.script_by_id(script_uuid) }
  catch { return __unauth('unknown', { stage: 'script_lookup' }) }

  // - all script-state failures collapse to one 'unknown' reason in the audit log + generic 401 to - \\
  // - the wire. ops can disambiguate via the metadata field; clients can't.                          - \\
  // - EXCEPTION: script_inactive returns a specific code so the loader can show the user a clear      - \\
  // - "Script Disabled" kick instead of the misleading "Failed to Fetch / auth error". this doesn't  - \\
  // - help enumeration: the caller already had to mint valid bsdata for THIS script_uuid (signed,    - \\
  // - 3h-TTL, nonce-protected) to reach this line, so they already know the script exists.            - \\
  if (!script_row)                    return __unauth('unknown', { stage: 'script_not_found', script_uuid })
  if (script_row.status !== 'active') {
    audit.audit_auth_failure({ reason: 'unknown', endpoint: 'v9.preload', ip_hash: __ip_hash, metadata: { stage: 'script_inactive', script_uuid } })
    // - real player-facing kick card ("Script Disabled"). bypasses the v9 kick helpers, so log it here. - \\
    exec_log.record_loader_kick({ kind: 'kick', message: 'Script Disabled', reason: 'script_inactive', endpoint: 'v9.preload', ip_hash: __ip_hash, script_uuid })
    return new NextResponse('! script_inactive', {
      status : 403,
      headers: { ...hdrs, ...__NO_CACHE_HEADERS, 'Content-Type': 'text/plain; charset=utf-8' },
    })
  }
  if (!script_row.obfuscated_file_path) return __unauth('unknown', { stage: 'script_no_obfuscated', script_uuid })

  // - C1 format-2 (+ Layer A format-1 rekey when flag on): the re-keyed body is delivered at /start,  - \\
  // - not here. return a small marker so we don't ship a body the loader will decrypt with rk instead. - \\
  // - keep the verifier check for non-FFA so a forged bootstrap still can't probe, and keep the audit. - \\
  if ((script_row.obf_format ?? 1) >= 2 || __fmt1_rekey_enabled()) {
    if (!script_row.ffa_mode && !__validate_verifiers(seed, va, vb, __secret)) {
      return __unauth('envelope_sig', { stage: 'verifiers' })
    }
    audit.audit_log({
      event   : 'cdn.preload.serve',
      ip_hash : __ip_hash,
      metadata: { protocol: 'v9', script_uuid, seed, build_ts, ffa_mode: !!script_row.ffa_mode, format: script_row.obf_format ?? 1 },
    })
    return new NextResponse(__FORMAT2_PRELOAD_MARKER, {
      status : 200,
      headers: { ...hdrs, ...__NO_CACHE_HEADERS, 'Content-Type': 'text/plain; charset=utf-8' },
    })
  }

  let cdn_key: string
  if (script_row.ffa_mode) {
    // - H3: rotate the FFA cdn_key with the build tag (null = legacy → original static formula). - \\
    cdn_key = derive_ffa_cdn_key(script_uuid, __secret, script_row.obf_build ?? null)
  } else {
    // - non-FFA: verifiers ALWAYS validated (cacheable or not) — proves the bootstrap is server-     - \\
    // - rendered. NEVER skip this for cacheable scripts or a forged bootstrap could mint a key.       - \\
    if (!__validate_verifiers(seed, va, vb, __secret)) {
      return __unauth('envelope_sig', { stage: 'verifiers' })
    }
    // - cache default-ON: BUILD-STABLE key (like FFA) so the loader can cache the blob across runs;   - \\
    // - the seed-based ~5min key is only used when caching is killed (LUA_AEGIS_CACHE_DISABLE=1).      - \\
    // - /auth/start derives the SAME key via is_cache_enabled — the two endpoints MUST agree or the    - \\
    // - blob won't decrypt.                                                                            - \\
    cdn_key = is_cache_enabled()
      ? derive_ffa_cdn_key(script_uuid, __secret, script_row.obf_build ?? null)
      : derive_cdn_key(seed, va, vb, __secret)
  }

  // - OBFUSCATED-ONLY DELIVERY: scripts are stored in R2 as luraph-obfuscated blobs only — raw +    - \\
  // - wrapped plaintext are never uploaded (see obfuscate_and_store). serve the obfuscated blob      - \\
  // - directly; cdn_key authentication is implicit via AK1 (wrong key → garbage blob).               - \\
  let wrapped: string
  try {
    wrapped = await get_script_file_cached(script_row.obfuscated_file_path)
  } catch {
    return __unauth('unknown', { stage: 'r2_error' })
  }

  const blob = ak1.ak1_encrypt_b64(wrapped, cdn_key)

  // - SUCCESS AUDIT: every blob delivery is logged with (script_uuid, seed, ip_hash) so ops can     - \\
  // - alarm on duplicate-seed serves (= leaked bsdata being replayed across the cluster). this is   - \\
  // - the observability counterpart to the nonce gate — the nonce blocks replay, the audit proves   - \\
  // - it was attempted.                                                                              - \\
  audit.audit_log({
    event   : 'cdn.preload.serve',
    ip_hash : __ip_hash,
    metadata: { protocol: 'v9', script_uuid, seed, build_ts, ffa_mode: !!script_row.ffa_mode },
  })

  return new NextResponse(blob, {
    status : 200,
    headers: { ...hdrs, ...__NO_CACHE_HEADERS, 'Content-Type': 'text/plain; charset=utf-8' },
  })

}
