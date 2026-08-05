import { NextRequest } from 'next/server'
import * as jose       from 'jose'
import * as env        from '@/lib/env'

/**
 * @description resolve the current account ID from the signed session cookie.
 * @param {NextRequest} req
 * @returns {Promise<string | null>}
 */
export async function referral_account_from_session(req: NextRequest): Promise<string | null> {

  const token = req.cookies.get('__atmc__sess__')?.value
  if (!token) return null
  try {
    const secret      = new TextEncoder().encode(env.req_secret('JWT_SECRET', 'dev-secret-change-me'))
    const { payload } = await jose.jwtVerify(token, secret, { algorithms: ['HS256'] })
    return typeof payload.sub === 'string' && payload.sub.length > 0 ? payload.sub : null
  } catch {
    return null
  }

}
