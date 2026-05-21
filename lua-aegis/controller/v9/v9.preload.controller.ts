// - v9 cdn preload — same wire as v8 (s + gyj opaque tokens) but ALL errors collapse to a single   - \\
// - generic 401 response so the loader can't be used to enumerate script state (audit finding #5).   - \\
// - the script blob itself stays AK1-encrypted with cdn_key; integrity is gated by cdn_key possession - \\
// - which the loader only learns from /v9/start AFTER signing a valid envelope.                      - \\

import { NextRequest, NextResponse } from 'next/server'
import { createHash, createHmac }    from 'node:crypto'
import * as rate_limit               from '@core/security/rateLimit'
import * as middleware               from '@core/security/requestGuard'
import * as ak1                      from '@core/crypto/ak1'
import * as hash                     from '@core/crypto/hash'
import * as audit                    from '@core/logger/audit'
import * as projects_dal             from '@core/database/dal/projects'
import { consume_nonce }             from '@core/security/nonce_store'
import { get_script_file }           from '@core/storage/r2'
import { derive_cdn_key,
         derive_ffa_cdn_key }        from '@core/crypto/derive_key'
import { __rl_preload,
         __bootstrap_ttl_s }         from '@/lib/constants'
import * as env                      from '@/lib/env'

const __no_executor_msg = 'chikens donut'
const __ERR_AUTH        = '! auth error - 认证出问题了'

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
  const rl   = rate_limit.check_rate_limit(rate_limit.rl_key_ip('v9_preload', ip), __rl_preload.window_ms, __rl_preload.max)
  const hdrs = rate_limit.rate_limit_headers(__rl_preload.max, rl.remaining, rl.reset_ms)

  if (!rl.allowed) return new NextResponse('! Too Many Requests', { status: 429, headers: hdrs })

  const __sec     = env.req_secret('SESSION_SECRET', 'dev-secret-change-me')
  const __ip_hash = await hash.hash_ip(ip, __sec)

  const __unauth = (reason: audit.auth_failure_reason, meta?: Record<string, unknown>) => {
    audit.audit_auth_failure({ reason, endpoint: 'v9.preload', ip_hash: __ip_hash, metadata: meta })
    return new NextResponse(__ERR_AUTH, { status: 401, headers: { ...hdrs, 'Content-Type': 'text/plain; charset=utf-8' } })
  }

  // - gyj header required. confusing fallback message kept (matches v8 UX). - \\
  const gyj_raw = req.headers.get('gyj') ?? ''
  if (!gyj_raw) {
    return new NextResponse(__no_executor_msg, { status: 403, headers: { 'Content-Type': 'text/plain' } })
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

  // - REPLAY GUARD: single-use nonce keyed on (script_uuid, seed, build_ts). previously a captured  - \\
  // - bsdata triple was replayable for the entire __bootstrap_ttl_s window from any IP, letting a   - \\
  // - leaker fetch the wrapped+obfuscated blob unlimited times. now an atomic INSERT into            - \\
  // - auth_nonces per (script, seed, build) makes the first call consume; later calls hit unique-    - \\
  // - violation and 401. nonce string carries the v9pl scope tag for log filtering.                  - \\
  // - 32-char hex prefix keeps the nonce ≤128 chars (auth_nonces validation cap) while encoding all - \\
  // - three identifiers — collision-safe because `${seed}:${build_ts}` is a numeric pair.            - \\
  const __pl_nonce = `v9pl:${script_uuid}:${seed.toString(16)}:${build_ts.toString(16)}`
  if (!(await consume_nonce(__pl_nonce, 'preload', __bootstrap_ttl_s + 60))) {
    return __unauth('envelope_stale', { stage: 'pl_nonce_replay', script_uuid, seed })
  }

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
    return new NextResponse('! script_inactive', {
      status : 403,
      headers: { ...hdrs, 'Content-Type': 'text/plain; charset=utf-8' },
    })
  }
  if (!script_row.file_path)          return __unauth('unknown', { stage: 'script_no_file',   script_uuid })

  let cdn_key: string
  if (script_row.ffa_mode) {
    cdn_key = derive_ffa_cdn_key(script_uuid, __secret)
  } else {
    if (!__validate_verifiers(seed, va, vb, __secret)) {
      return __unauth('envelope_sig', { stage: 'verifiers' })
    }
    cdn_key = derive_cdn_key(seed, va, vb, __secret)
  }

  // - WRAP-ONCE DELIVERY: the blob was wrapped at upload time. prefer obfuscated (luraph, future)  - \\
  // - and fall back to wrapped. raw file_path is only used by the debug escape hatch. cdn_key       - \\
  // - authentication is implicit via AK1.                                                            - \\
  const __dev_nowrap = process.env.AEGIS_DEV_NOWRAP === '1'

  let wrapped: string
  if (__dev_nowrap) {

    try {
      const raw_source = await get_script_file(script_row.file_path)
      wrapped          = `local _ = ...\n${raw_source}`
    } catch {
      return __unauth('unknown', { stage: 'r2_error' })
    }

  } else {

    const blob_path = script_row.obfuscated_file_path ?? script_row.wrapped_file_path
    if (!blob_path) {
      return __unauth('unknown', { stage: 'script_not_wrapped', script_uuid })
    }

    // - fail-closed when LURAPH_REQUIRED=1 and the obfuscated artifact is missing: refuse to ship - \\
    // - the unobfuscated wrapped fallback. opt-in so dev/staging without luraph access still work. - \\
    const __luraph_required = env.req_secret('LURAPH_REQUIRED', '0') === '1'
    if (__luraph_required && !script_row.obfuscated_file_path) {
      return __unauth('unknown', { stage: 'luraph_required_but_missing', script_uuid })
    }

    try {
      wrapped = await get_script_file(blob_path)
    } catch {
      return __unauth('unknown', { stage: 'r2_error' })
    }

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
    headers: { ...hdrs, 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' },
  })

}
