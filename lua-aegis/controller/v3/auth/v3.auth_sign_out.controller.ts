import { NextResponse }  from 'next/server'
import * as models        from '@/models'
import * as cookies       from '@core/security/cookies'

/**
 * @description POST /api/v3/auth/sign-out — clear all session cookies
 * @returns {NextResponse} 200
 */
export async function handle_auth_sign_out(): Promise<NextResponse> {

  const res = NextResponse.json(models.msg_response('Signed out'), { status: 200 })
  cookies.clear_auth_cookies(res)
  return res

}
