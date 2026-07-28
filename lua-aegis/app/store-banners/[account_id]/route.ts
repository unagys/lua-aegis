import { NextRequest, NextResponse } from 'next/server'
import { get_store_banner }          from '@core/storage/r2'
import { check_rate_limit }          from '@core/security/rateLimit'
import { get_client_ip }             from '@core/security/requestGuard'

// - public hub-banner serve. deliberately NOT in the middleware matcher, so no auth-gate / host filter / - \\
// - CSP runs here — the object is a non-sensitive image streamed straight from R2 (the private scripts   - \\
// - bucket stays private). `account_id` is a strict UUID so it can't traverse to any other R2 key. 404   - \\
// - when the object is missing so the store page falls back to the default painting. mirrors             - \\
// - /store-logos/[account_id].                                                                            - \\

const __uuid_re = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

// - own per-IP brake (bypasses middleware). banners are edge-cached (immutable) after first load, so a  - \\
// - legit browser rarely reaches origin — a generous 240/min/IP only bites a spray of random ids.        - \\
const __rl_window_ms = 60_000
const __rl_max       = 240

/**
 * @description GET /store-banners/[account_id] — stream an account's uploaded storefront banner from R2.
 *   the stored url carries a ?v={ts} cache-bust stamp, so the bytes can be cached hard (immutable) — a
 *   re-upload changes the stamp and thus the cache key.
 * @param {NextRequest} req
 * @param {{ params: Promise<{ account_id: string }> }} ctx
 * @returns {Promise<Response>}
 */
export async function GET(req: NextRequest, ctx: { params: Promise<{ account_id: string }> }): Promise<Response> {

  const ip = get_client_ip(req)
  if (!check_rate_limit(`store_banner_serve:${ip}`, __rl_window_ms, __rl_max).allowed) {
    return new NextResponse('Too many requests', { status: 429 })
  }

  const { account_id } = await ctx.params
  if (!__uuid_re.test(account_id)) {
    return new NextResponse('Not found', { status: 404, headers: { 'Cache-Control': 'public, max-age=300' } })
  }

  const obj = await get_store_banner(account_id).catch(() => null)
  if (!obj) {
    // - short negative-cache so CF / the browser absorb repeats without re-hitting R2. a later upload - \\
    // - serves a fresh ?v= url, so this 404 is never served stale for a real banner.                  - \\
    return new NextResponse('Not found', { status: 404, headers: { 'Cache-Control': 'public, max-age=30' } })
  }

  return new NextResponse(obj.body as unknown as BodyInit, {
    status : 200,
    headers: {
      'Content-Type'          : obj.mime,
      // - never let a browser MIME-sniff these bytes as anything other than the stored image type — - \\
      // - defence-in-depth on top of the upload-side magic-byte validation.                          - \\
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control'         : 'public, max-age=31536000, immutable',
    },
  })

}
