import { NextRequest, NextResponse }  from 'next/server'
import * as jose                      from 'jose'
import * as rate_limit                from '@core/security/rateLimit'
import * as middleware                from '@core/security/requestGuard'
import * as models                    from '@/models'
import { __rl_api_public }            from '@/lib/constants'
import * as env                       from '@/lib/env'
import { payment_by_order_id }        from '@core/database/dal/payments'
import * as account_registry          from '@core/database/dal/account_registry'
import { capture_and_grant }          from '@/controller/v3/billing/_capture'

// - POST /api/v3/billing/checkout/capture — capture an approved PayPal order and grant the plan.      - \\
// - this is the fast UX path; the webhook is the authoritative backstop. both share the race-safe     - \\
// - complete-transition + grant so a plan is credited exactly once.                                    - \\

/**
 * @description capture an approved one-time PayPal order and grant plan time to the caller's account.
 *   idempotent: if the webhook already completed the order, returns the current plan/expiry without
 *   double-granting.
 * @param {NextRequest} req
 * @returns {NextResponse} 200 { plan, expiry_date_unix } | 400 | 401 | 403 | 404 | 429 | 502
 */
export async function handle_billing_checkout_capture(req: NextRequest): Promise<NextResponse> {

  const ip   = middleware.get_client_ip(req)
  const rl   = rate_limit.check_rate_limit(`billing_capture:${ip}`, __rl_api_public.window_ms, __rl_api_public.max)
  const hdrs = rate_limit.rate_limit_headers(__rl_api_public.max, rl.remaining, rl.reset_ms)

  if (!rl.allowed) {
    return NextResponse.json(models.err_response('Rate limit exceeded', 'RATE_LIMIT'), { status: 429, headers: hdrs })
  }

  const token = req.cookies.get('__atmc__sess__')?.value
  if (!token) {
    return NextResponse.json(models.err_response('Unauthorized', 'UNAUTHORIZED'), { status: 401, headers: hdrs })
  }

  let account_uuid: string
  try {
    const secret      = new TextEncoder().encode(env.req_secret('JWT_SECRET', 'dev-secret-change-me'))
    const { payload } = await jose.jwtVerify(token, secret, { algorithms: ['HS256'] })
    account_uuid      = payload.sub as string
  } catch {
    return NextResponse.json(models.err_response('Invalid session', 'UNAUTHORIZED'), { status: 401, headers: hdrs })
  }

  let order_id: string
  try {
    const body = await req.json() as { order_id?: unknown }
    order_id   = typeof body.order_id === 'string' ? body.order_id.trim() : ''
  } catch {
    return NextResponse.json(models.err_response('Invalid request body', 'BAD_REQUEST'), { status: 400, headers: hdrs })
  }

  if (!order_id) {
    return NextResponse.json(models.err_response('order_id is required', 'BAD_REQUEST'), { status: 400, headers: hdrs })
  }

  // - the pending row must exist AND belong to the caller — a session can only capture its own order. - \\
  const payment = await payment_by_order_id(order_id)
  if (!payment) {
    return NextResponse.json(models.err_response('Order not found', 'NOT_FOUND'), { status: 404, headers: hdrs })
  }
  if (payment.account_id !== account_uuid) {
    return NextResponse.json(models.err_response('Forbidden', 'FORBIDDEN'), { status: 403, headers: hdrs })
  }

  // - already completed (webhook won the race) → return current account state, idempotent success. - \\
  if (payment.status === 'completed') {
    const acct = await account_registry.registry_by_uuid(account_uuid)
    return NextResponse.json(
      models.ok_response({ plan: payment.plan, expiry_date_unix: acct?.expiry_date_unix ?? 0, already_processed: true }),
      { headers: hdrs },
    )
  }
  if (payment.status !== 'created') {
    return NextResponse.json(models.err_response('This checkout is no longer pending', 'INVALID_PAYMENT_STATE'), { status: 409, headers: hdrs })
  }

  // - capture + grant via the shared helper (same path the webhook backstop uses). - \\
  const outcome = await capture_and_grant(order_id)

  if (outcome.status === 'granted') {
    return NextResponse.json(
      models.ok_response({ plan: outcome.plan, expiry_date_unix: outcome.expiry_date_unix }),
      { headers: hdrs },
    )
  }

  // - webhook already completed it (or a concurrent capture won) → return current account state. - \\
  if (outcome.status === 'already') {
    const acct = await account_registry.registry_by_uuid(account_uuid)
    return NextResponse.json(
      models.ok_response({ plan: outcome.plan, expiry_date_unix: acct?.expiry_date_unix ?? 0, already_processed: true }),
      { headers: hdrs },
    )
  }

  if (outcome.status === 'amount_mismatch') {
    return NextResponse.json(models.err_response('Payment amount mismatch', 'AMOUNT_MISMATCH'), { status: 400, headers: hdrs })
  }

  if (outcome.status === 'not_found' || outcome.status === 'account_gone') {
    return NextResponse.json(models.err_response('Account not found', 'NOT_FOUND'), { status: 404, headers: hdrs })
  }

  // - capture_failed - \\
  return NextResponse.json(models.err_response('Payment was not completed', 'CAPTURE_FAILED'), { status: 400, headers: hdrs })

}
