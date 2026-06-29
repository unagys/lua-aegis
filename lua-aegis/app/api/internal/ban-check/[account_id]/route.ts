import { NextRequest, NextResponse }      from 'next/server'
import { timingSafeEqual }                from 'crypto'
import { is_account_banned_cached }       from '@core/security/ban_cache'
import { account_by_id }                  from '@core/database/dal/accounts'
import * as env                           from '@/lib/env'

// - internal-only ban-status lookup. consumed by middleware silent-refresh (edge runtime)              - \\
// - so the refresh-token path can reject banned accounts before re-minting a fresh access token.        - \\
// -                                                                                                       - \\
// - bypasses middleware (the matcher excludes /api/internal/*) so calls don't recurse through the          - \\
// - silent-refresh path themselves. node runtime so `is_account_banned_cached` (ioredis + supabase) works. - \\

// - constant-time compare for the x-internal-key header. avoids the !=== timing oracle on the secret. - \\
function __ct_equal(a: string, b: string): boolean {

  if (a.length !== b.length) return false
  try {
    return timingSafeEqual(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'))
  } catch {
    return false
  }

}

/**
 * @description GET /api/internal/ban-check/[account_id] — returns `{ banned, cred_epoch }` for the
 *   requested account. gated by `x-internal-key` constant-time header check.
 *
 *   any auth failure → 403 with a generic body so the client can't distinguish "wrong key" from
 *   "missing key" from "no account" from probe attempts.
 *
 * @param {NextRequest} req
 * @param {{ params: Promise<{ account_id: string }> }} ctx
 * @returns {Promise<NextResponse>}
 */
export async function GET(

  req: NextRequest,
  ctx: { params: Promise<{ account_id: string }> },

): Promise<NextResponse> {

  const internal_key = req.headers.get('x-internal-key') ?? ''
  const expected_key = env.req_secret('INTERNAL_API_KEY', '')
  if (!expected_key || !__ct_equal(internal_key, expected_key)) {
    return NextResponse.json({ ok: false }, { status: 403 })
  }

  const { account_id } = await ctx.params
  if (!account_id || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(account_id)) {
    return NextResponse.json({ ok: false, banned: false, cred_epoch: null }, { status: 400 })
  }

  try {
    // - return the live cred_epoch alongside ban status so the middleware can evict a session whose JWT - \\
    // - predates a password reset (cred_epoch bump) — on EVERY endpoint, not just /auth/me. account     - \\
    // - lookup failure → cred_epoch:null, which the caller treats as "don't evict" (fail-open).         - \\
    const [banned, account] = await Promise.all([
      is_account_banned_cached(account_id),
      account_by_id(account_id).catch(() => null),
    ])
    return NextResponse.json({ ok: true, banned, cred_epoch: account?.cred_epoch ?? null }, { status: 200 })
  } catch (e) {
    console.log('[ - INTERNAL_BAN_CHECK - ]', (e as Error).message, '| id:', account_id)
    // - fail-open: caller decides whether to block. returning banned:false matches the cached helper's - \\
    // - own fail-open semantics so a transient infra blip doesn't lock everyone out.                    - \\
    return NextResponse.json({ ok: false, banned: false, cred_epoch: null }, { status: 500 })
  }

}
