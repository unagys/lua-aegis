import { NextRequest, NextResponse } from 'next/server'
import { get_avatar }                from '@core/storage/r2'
import { check_rate_limit }          from '@core/security/rateLimit'
import { get_client_ip }             from '@core/security/requestGuard'

// - public avatar serve. deliberately NOT in the middleware matcher, so no auth-gate / host filter / - \\
// - CSP runs here — the object is a non-sensitive image streamed straight from the PRIVATE R2 bucket  - \\
// - (the bucket itself stays private; scripts never leak). `id` is a strict UUID so it can't traverse  - \\
// - to any other R2 key. 404 when the object is missing so the client falls back to its resolved       - \\
// - default (discord avatar / template) instead of showing a broken image.                             - \\

const __uuid_re = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

// - because this route bypasses middleware it carries its OWN per-IP brake. avatars are edge-cached    - \\
// - (immutable) after first load, so a legit browser rarely reaches origin — a generous 240/min/IP     - \\
// - only ever bites a spray of random ids, capping the unauthenticated R2 GetObject amplification.      - \\
const __rl_window_ms = 60_000
const __rl_max       = 240

/**
 * @description GET /avatars/[id] — stream an account's uploaded avatar from R2. the stored url carries
 *   a ?v={ts} cache-bust stamp, so the bytes can be cached hard (immutable) — a re-upload changes the
 *   stamp and thus the cache key.
 * @param {NextRequest} req
 * @param {{ params: Promise<{ id: string }> }} ctx
 * @returns {Promise<Response>}
 */
export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }): Promise<Response> {

  const ip = get_client_ip(req)
  if (!check_rate_limit(`avatar_serve:${ip}`, __rl_window_ms, __rl_max).allowed) {
    return new NextResponse('Too many requests', { status: 429 })
  }

  const { id } = await ctx.params
  if (!__uuid_re.test(id)) {
    return new NextResponse('Not found', { status: 404, headers: { 'Cache-Control': 'public, max-age=300' } })
  }

  const obj = await get_avatar(id).catch(() => null)
  if (!obj) {
    // - short negative-cache so CF / the browser absorb repeats without re-hitting R2. a later upload - \\
    // - serves a fresh ?v= url, so this 404 is never served stale for a real avatar.                  - \\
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
