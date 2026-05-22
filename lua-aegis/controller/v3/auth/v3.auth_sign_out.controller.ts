import { NextResponse }  from 'next/server'
import * as models        from '@/models'
import * as cookies       from '@core/security/cookies'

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
export async function handle_auth_sign_out(): Promise<NextResponse> {

  const res = NextResponse.json(models.msg_response('Signed out'), { status: 200 })
  cookies.clear_auth_cookies(res)
  // - quoted token list per spec. "executionContexts" forces the browser to drop the bfcache entry - \\
  // - for this origin so Back / Forward navigation can't restore the pre-logout in-memory state.   - \\
  res.headers.set('Clear-Site-Data', '"cache", "cookies", "storage", "executionContexts"')
  return res

}
