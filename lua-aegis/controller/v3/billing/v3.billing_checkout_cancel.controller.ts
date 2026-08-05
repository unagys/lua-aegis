import { NextRequest, NextResponse } from 'next/server'
import * as jose                     from 'jose'
import * as models                   from '@/models'
import * as env                      from '@/lib/env'
import * as rate_limit               from '@core/security/rateLimit'
import * as request_guard            from '@core/security/requestGuard'
import * as referrals                from '@core/database/dal/referrals'
import { __rl_api_public }           from '@/lib/constants'

/**
 * @description cancel one session-owned pending PayPal checkout and release its referral reservation.
 * @param {NextRequest} req
 * @returns {Promise<NextResponse>}
 */
export async function handle_billing_checkout_cancel(req: NextRequest): Promise<NextResponse> {

  const ip      = request_guard.get_client_ip(req)
  const limited = rate_limit.check_rate_limit(`billing_cancel:${ip}`, __rl_api_public.window_ms, __rl_api_public.max)
  const headers = rate_limit.rate_limit_headers(__rl_api_public.max, limited.remaining, limited.reset_ms)
  if (!limited.allowed) return NextResponse.json(models.err_response('Rate limit exceeded', 'RATE_LIMIT'), { status: 429, headers })

  const token = req.cookies.get('__atmc__sess__')?.value
  if (!token) return NextResponse.json(models.err_response('Unauthorized', 'UNAUTHORIZED'), { status: 401, headers })

  let account_id: string
  try {
    const secret      = new TextEncoder().encode(env.req_secret('JWT_SECRET', 'dev-secret-change-me'))
    const { payload } = await jose.jwtVerify(token, secret, { algorithms: ['HS256'] })
    if (typeof payload.sub !== 'string') throw new Error('Invalid session subject')
    account_id = payload.sub
  } catch {
    return NextResponse.json(models.err_response('Invalid session', 'UNAUTHORIZED'), { status: 401, headers })
  }

  const guard = request_guard.guard_request(req, { max_body_kb: 8, require_json: true })
  if (!guard.ok) return NextResponse.json(models.err_response('Invalid request', 'BAD_REQUEST'), { status: 400, headers })

  let reference = ''
  try {
    const body = await req.json() as { reference?: unknown }
    reference  = typeof body.reference === 'string' ? body.reference.trim() : ''
  } catch {
    return NextResponse.json(models.err_response('Invalid request body', 'BAD_REQUEST'), { status: 400, headers })
  }
  if (!reference || reference.length > 200) {
    return NextResponse.json(models.err_response('Payment reference is required', 'VALIDATION_ERROR'), { status: 422, headers })
  }

  try {
    const cancelled = await referrals.referral_cancel_checkout(account_id, reference)
    return NextResponse.json(models.ok_response({ cancelled }), { headers })
  } catch (error) {
    console.log('[ - BILLING CANCEL - ] reconciliation failed:', (error as Error).message)
    return NextResponse.json(models.err_response('Could not reconcile the cancelled checkout', 'INTERNAL'), { status: 500, headers })
  }

}
