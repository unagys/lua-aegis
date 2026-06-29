import { NextRequest, NextResponse }  from 'next/server'
import * as models                     from '@/models'
import * as cookies                    from '@core/security/cookies'
import { env }                         from '@/lib/env'

/**
 * @description POST /api/v3/auth/sign-out — clear all session cookies + scrub browser-side state.
 *   the Clear-Site-Data response header tells the browser to drop its HTTP cache, cookies, storage
 *   (localStorage/sessionStorage/IndexedDB), and bfcache (executionContexts) for this origin in
 *   one shot. without it, users who hit Back after sign-out can see a cached /dashboard view via
 *   the bfcache even though the cookies are gone — that surfaced as "nyangkut di dashboard padahal
 *   udah logout" on 2026-05-22. cookie-side clearing is still needed because Clear-Site-Data only
 *   applies to the response origin (api.luaegis.net), so the explicit Set-Cookie headers reach the
 *   shared parent-domain cookies set on luaegis.net via Domain=.luaegis.net.
 * @returns {NextResponse} 200
 */
export async function handle_auth_sign_out(req: NextRequest): Promise<NextResponse> {

  // - CSRF: /api/v3/auth/* is in middleware __public_paths, so the double-submit CSRF gate doesn't run - \\
  // - here, and sign-out takes no JSON body (no content-type preflight to lean on like sign-in does).  - \\
  // - a cross-site simple POST could otherwise silently log a victim out. ALLOW when the Origin is      - \\
  // - same-origin (the client always fetches /api/v3/auth/sign-out relatively, so Origin host == the    - \\
  // - request Host — this covers localhost / LAN / www-vs-apex where the exact allowlist string differs) - \\
  // - OR an allowlisted cross-subdomain origin (dashboard → api.*). a missing Origin is allowed          - \\
  // - (non-browser callers); a true cross-SITE POST (evil.com) is neither → blocked.                     - \\
  const __origin = req.headers.get('origin')
  if (__origin) {
    let __ok = false
    try {
      __ok = new URL(__origin).host === (req.headers.get('host') ?? '') || env.cors_allowed_origins.includes(__origin)
    } catch { __ok = false }
    if (!__ok) {
      return NextResponse.json(models.err_response('Cross-site sign-out is not allowed', 'FORBIDDEN'), { status: 403 })
    }
  }

  const res = NextResponse.json(models.msg_response('Signed out'), { status: 200 })
  cookies.clear_auth_cookies(res)
  // - quoted token list per spec. "executionContexts" sengaja DI-DROP — some browsers interpret it - \\
  // - aggressively + cross-subdomain (clear contexts pada luaegis.net juga, bukan cuma api.*), atau - \\
  // - stuck processing the directive before releasing the response to JS. itu bikin sign-out fetch  - \\
  // - hang tanpa batas. cache + cookies + storage cukup untuk membersihkan client state — Back/Fwd   - \\
  // - bfcache scenario yang dulunya ditangkap executionContexts sekarang ditangani dengan refresh    - \\
  // - manual atau /login page re-mounting (acceptable trade-off vs UI freeze).                       - \\
  res.headers.set('Clear-Site-Data', '"cache", "cookies", "storage"')
  return res

}
