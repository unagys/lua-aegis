import { NextRequest, NextResponse } from 'next/server'
import { get_membership_avatar }    from '@core/storage/r2'
import { check_rate_limit }         from '@core/security/rateLimit'
import { get_client_ip }            from '@core/security/requestGuard'

// - public serve for owner-set membership override avatars. mirrors /avatars/[id]: outside middleware,   - \\
// - own per-IP brake, strict UUID id (no traversal), streamed from the PRIVATE R2 bucket, 404 → client   - \\
// - falls back to the member's resolved account avatar. distinct key namespace so it can't read an        - \\
// - account avatar object.                                                                                - \\

const __uuid_re      = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const __rl_window_ms = 60_000
const __rl_max       = 240

/**
 * @description GET /avatars/membership/[id] — stream a membership override avatar from R2.
 * @param {NextRequest} req
 * @param {{ params: Promise<{ id: string }> }} ctx
 * @returns {Promise<Response>}
 */
export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }): Promise<Response> {

  const ip = get_client_ip(req)
  if (!check_rate_limit(`membership_avatar_serve:${ip}`, __rl_window_ms, __rl_max).allowed) {
    return new NextResponse('Too many requests', { status: 429 })
  }

  const { id } = await ctx.params
  if (!__uuid_re.test(id)) {
    return new NextResponse('Not found', { status: 404, headers: { 'Cache-Control': 'public, max-age=300' } })
  }

  const obj = await get_membership_avatar(id).catch(() => null)
  if (!obj) {
    return new NextResponse('Not found', { status: 404, headers: { 'Cache-Control': 'public, max-age=30' } })
  }

  return new NextResponse(obj.body as unknown as BodyInit, {
    status : 200,
    headers: {
      'Content-Type'          : obj.mime,
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control'         : 'public, max-age=31536000, immutable',
    },
  })

}
