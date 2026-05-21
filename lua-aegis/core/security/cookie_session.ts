import { NextRequest } from 'next/server'
import * as jose       from 'jose'
import * as env         from '@/lib/env'

// - shared cookie-session verification helper.                                                       - \\
// - the dashboard's session JWT lives in the `__atmc__sess__` cookie. controllers that want to       - \\
// -  accept dashboard cookie auth (in addition to / instead of Bearer api_key) call verify_cookie     - \\
// -  to recover the owner_id (sub claim) without re-implementing the jose dance every time.           - \\
// - extracted from controller/v3/projects/v3.user_actions.controller.ts where it lived inline as      - \\
// -  __verify_session. that file should be migrated to import from here in a follow-up sweep.          - \\

/**
 * @description verify the dashboard session cookie and return the owner account id (sub claim).
 *   returns null when the cookie is missing OR the JWT is invalid / expired / signed with the wrong
 *   secret. callers treat null as "no cookie auth" — they may still try Bearer or 401.
 * @param {NextRequest} req
 * @returns {Promise<string | null>}
 */
export async function verify_cookie(req: NextRequest): Promise<string | null> {

  const __token = req.cookies.get('__atmc__sess__')?.value
  if (!__token) return null

  try {
    const __secret    = new TextEncoder().encode(env.req_secret('JWT_SECRET', 'dev-secret-change-me'))
    const { payload } = await jose.jwtVerify(__token, __secret, { algorithms: ['HS256'] })
    const __sub       = payload.sub
    return typeof __sub === 'string' && __sub.length > 0 ? __sub : null
  } catch {
    return null
  }

}
