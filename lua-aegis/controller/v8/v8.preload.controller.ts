// - v8 cdn preload — serves ak1-encrypted script blob via opaque pre-computed tokens - \\
// - s= : AK1-encrypted(JSON{u,s,a,b,t}, HMAC(secret,'ae-pl-v1')) from _bsdata0[17] - \\
// - gyj: AK1-encrypted(JSON{g,x,n,v},   HMAC(secret,'ae-gyj-v1')) from _bsdata0[18] - \\

import { NextRequest, NextResponse }  from 'next/server'
import { createHash, createHmac }    from 'node:crypto'
import * as rate_limit               from '@core/security/rateLimit'
import * as middleware               from '@core/security/requestGuard'
import * as ak1                      from '@core/crypto/ak1'
import * as projects_dal             from '@core/database/dal/projects'
import { get_script_file }           from '@core/storage/r2'
import { derive_cdn_key,
         derive_ffa_cdn_key }        from '@core/crypto/derive_key'
import { __rl_preload,
         __bootstrap_ttl_s }        from '@/lib/constants'
import * as env                      from '@/lib/env'

// - preload token payload shape - \\
interface __pl_token_payload {
  u : string   // - script_uuid - \\
  s : number   // - seed uint32 - \\
  a : number   // - verifier_a uint32 - \\
  b : number   // - verifier_b uint32 - \\
  t : number   // - build_ts unix seconds - \\
}

/**
 * @description derive the 32-char pl_key from BOOTSTRAP_SECRET
 * @param {string} secret - BOOTSTRAP_SECRET
 * @returns {string} 32-char hex key
 */
function _pl_key(secret: string): string {

  return createHmac('sha256', secret).update('ae-pl-v1').digest('hex').slice(0, 32)

}

/**
 * @description verify that (va, vb) = MD5(secret + seed) uint32 pair
 * @param {number} seed   - uint32 seed from token
 * @param {number} va     - uint32 verifier_a
 * @param {number} vb     - uint32 verifier_b
 * @param {string} secret - BOOTSTRAP_SECRET
 * @returns {boolean}
 */
function _validate_verifiers(seed: number, va: number, vb: number, secret: string): boolean {

  const md5_hex    = createHash('md5').update(secret + seed).digest('hex')
  const expected_a = (parseInt(md5_hex.slice(0,  8), 16)) >>> 0
  const expected_b = (parseInt(md5_hex.slice(8, 16), 16)) >>> 0
  return expected_a === va && expected_b === vb

}

// - gyj_payload shape - \\
interface __gyj_payload {
  g : string   // - script_uuid - \\
  x : number   // - seed - \\
  n : number   // - build_ts - \\
  v : number   // - va ^ vb - \\
}

const __no_executor_msg = 'chikens donut'

/**
 * @description GET /api/v8/pl?s={s_token} + header gyj={gyj_token}
 *   two opaque AK1-encrypted tokens required — both pre-computed in _bsdata0 by build_bootstrap.
 *   missing gyj header returns a human-readable message (confuses script kiddies).
 *   s= : AK1-encrypted JSON{u,s,a,b,t} — carries script_uuid, seed, verifiers, timestamp.
 *   gyj: AK1-encrypted JSON{g,x,n,v}   — cross-validated against s= internals.
 *
 * @param {NextRequest} req
 * @returns {NextResponse} 200 ak1 blob | 400 | 403 | 404 | 410 | 429 | 500
 */
export async function handle_preload(req: NextRequest): Promise<NextResponse> {

  const ip   = middleware.get_client_ip(req)
  const rl   = rate_limit.check_rate_limit(`preload:${ip}`, __rl_preload.window_ms, __rl_preload.max)
  const hdrs = rate_limit.rate_limit_headers(__rl_preload.max, rl.remaining, rl.reset_ms)

  if (!rl.allowed) {
    return new NextResponse('rate_limit', { status: 429, headers: hdrs })
  }

  // - gyj header required — missing means unsupported executor or manual request - \\
  const gyj_raw = req.headers.get('gyj') ?? ''
  if (!gyj_raw) {
    return new NextResponse(__no_executor_msg, { status: 403, headers: { 'Content-Type': 'text/plain' } })
  }

  // - s= carries encrypted payload — no plain UUID in URL ever - \\
  const s_raw = req.nextUrl.searchParams.get('s') ?? ''
  if (!s_raw) {
    return new NextResponse('bad_request', { status: 400, headers: hdrs })
  }

  // - strict: missing BOOTSTRAP_SECRET in prod must NOT silently fall back to the dev literal — that - \\
  // - would leak the script blob to anyone who can read this controller's source. v9 already uses    - \\
  // - req_secret_strict; v8 now matches.                                                              - \\
  const __secret   = env.req_secret_strict('BOOTSTRAP_SECRET', 'lua-aegis-dev-bootstrap')

  // - strip outer wire layers — s= and gyj use different keys so they look unrelated - \\
  const __s_wire_key   = createHmac('sha256', __secret).update('ae-s0-v1').digest('hex').slice(0, 32)
  const __gyj_wire_key = createHmac('sha256', __secret).update('ae-g1-v1').digest('hex').slice(0, 32)
  const s_inner        = ak1.ak1_decrypt(s_raw, __s_wire_key)
  const gyj_inner      = ak1.ak1_decrypt(gyj_raw, __gyj_wire_key)
  if (!s_inner || !gyj_inner) {
    return new NextResponse('bad_request', { status: 400, headers: hdrs })
  }

  const __pl_key  = _pl_key(__secret)
  const decrypted = ak1.ak1_decrypt(s_inner, __pl_key)
  if (!decrypted) {
    return new NextResponse('bad_request', { status: 400, headers: hdrs })
  }

  let token: __pl_token_payload
  try { token = JSON.parse(decrypted) as __pl_token_payload }
  catch { return new NextResponse('bad_request', { status: 400, headers: hdrs }) }

  const { u: script_uuid, s: seed, a: va, b: vb, t: build_ts } = token

  if (
    typeof script_uuid !== 'string' ||
    typeof seed        !== 'number' ||
    typeof va          !== 'number' ||
    typeof vb          !== 'number' ||
    typeof build_ts    !== 'number'
  ) {
    return new NextResponse('bad_request', { status: 400, headers: hdrs })
  }

  // - bootstrap TTL check - \\
  const now_s = Math.floor(Date.now() / 1000)
  if (now_s - build_ts > __bootstrap_ttl_s || build_ts > now_s + 60) {
    return new NextResponse('expired', { status: 410, headers: hdrs })
  }

  // - validate gyj: decrypt inner layer and cross-check against s= internals - \\
  const __gyj_key     = createHmac('sha256', __secret).update('ae-gyj-v1').digest('hex').slice(0, 32)
  const gyj_decrypted = ak1.ak1_decrypt(gyj_inner, __gyj_key)
  if (!gyj_decrypted) {
    return new NextResponse('forbidden', { status: 403, headers: hdrs })
  }

  let gyj: __gyj_payload
  try { gyj = JSON.parse(gyj_decrypted) as __gyj_payload }
  catch { return new NextResponse('forbidden', { status: 403, headers: hdrs }) }

  if (gyj.g !== script_uuid || gyj.x !== seed || gyj.n !== build_ts) {
    return new NextResponse('forbidden', { status: 403, headers: hdrs })
  }

  let script_row: Awaited<ReturnType<typeof projects_dal.script_by_id>>
  try {
    script_row = await projects_dal.script_by_id(script_uuid)
  } catch {
    return new NextResponse('internal', { status: 500, headers: hdrs })
  }

  if (!script_row)                    return new NextResponse('not_found',      { status: 404, headers: hdrs })
  if (script_row.status !== 'active') return new NextResponse('script_inactive',{ status: 403, headers: hdrs })
  if (!script_row.file_path)          return new NextResponse('no_file',        { status: 404, headers: hdrs })

  let cdn_key: string

  if (script_row.ffa_mode) {

    // - ffa: stable key from script_uuid + secret — no verifier check needed - \\
    cdn_key = derive_ffa_cdn_key(script_uuid, __secret)

  } else {

    // - whitelist: verify bootstrap verifiers match MD5(secret+seed) - \\
    if (!_validate_verifiers(seed, va, vb, __secret)) {
      return new NextResponse('forbidden', { status: 403, headers: hdrs })
    }

    cdn_key = derive_cdn_key(seed, va, vb, __secret)

  }

  // - WRAP-ONCE DELIVERY: the blob was wrapped at upload time (wrap_script_static). prefer        - \\
  // - obfuscated (luraph, future) and fall back to wrapped. raw file_path is only used by the      - \\
  // - AEGIS_DEV_NOWRAP escape hatch for debug. cdn_key authentication is implicit via AK1 — wrong   - \\
  // - key produces a garbage blob.                                                                   - \\
  const __dev_nowrap = process.env.AEGIS_DEV_NOWRAP === '1'

  let wrapped: string
  if (__dev_nowrap) {

    try {
      const raw_source = await get_script_file(script_row.file_path)
      wrapped          = `local _ = ...\n${raw_source}`
    } catch {
      return new NextResponse('r2_error', { status: 500, headers: hdrs })
    }

  } else {

    const blob_path = script_row.obfuscated_file_path ?? script_row.wrapped_file_path
    if (!blob_path) {
      // - script has not been backfilled yet (legacy row without wrapped_file_path). return 404 so   - \\
      // - the owner knows to re-upload (or ops can run backfill_wrap_scripts.ts).                     - \\
      return new NextResponse('script_not_wrapped', { status: 404, headers: hdrs })
    }

    try {
      wrapped = await get_script_file(blob_path)
    } catch {
      return new NextResponse('r2_error', { status: 500, headers: hdrs })
    }

  }

  const blob = ak1.ak1_encrypt_b64(wrapped, cdn_key)

  return new NextResponse(blob, {
    status : 200,
    headers: {
      ...hdrs,
      'Content-Type' : 'text/plain; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  })

}
