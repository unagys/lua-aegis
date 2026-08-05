import { NextRequest, NextResponse }  from 'next/server'
import * as jose                      from 'jose'
import * as rate_limit                from '@core/security/rateLimit'
import * as middleware                from '@core/security/requestGuard'
import * as models                    from '@/models'
import { __rl_api_public }            from '@/lib/constants'
import * as env                       from '@/lib/env'
import { paypal_fetch }               from '@/lib/paypal/client'
import { get_one_time_option,
         amount_string,
         pricing_currency }           from '@/lib/pricing'
import { payment_create_pending }     from '@core/database/dal/payments'
import * as account_registry          from '@core/database/dal/account_registry'
import { referral_reserve_checkout,
         referral_release_checkout }  from '@core/database/dal/referrals'
import * as plan_math                 from '@/lib/billing/plan_math'
import { compute_checkout_amount }    from '@/lib/billing/referral_pricing'
import { __referral_max_credit_ratio,
         __referral_min_charge_usd }  from '@/lib/referral/config'
import type { account_plan }          from '@/models'
import * as referral_identity         from '@core/security/referral_identity'

// - POST /api/v3/billing/checkout/create — start a one-time PayPal purchase for the current account. - \\
// - the charge amount is derived SERVER-SIDE from lib/pricing.ts; the client only names (plan, months). - \\

/**
 * @description create a PayPal order for a one-time plan purchase and record a pending payment row.
 *   session-authed — the purchase is always credited to the caller's own account (the JWT sub).
 * @param {NextRequest} req
 * @returns {NextResponse} 200 { order_id, approve_url } | 400 | 401 | 422 | 429 | 502
 */
export async function handle_billing_checkout_create(req: NextRequest): Promise<NextResponse> {

  const ip   = middleware.get_client_ip(req)
  const checkout_ip_prefix_hash = await referral_identity.referral_ip_prefix_hash(ip)
  const rl   = rate_limit.check_rate_limit(`billing_create:${ip}`, __rl_api_public.window_ms, __rl_api_public.max)
  const hdrs = rate_limit.rate_limit_headers(__rl_api_public.max, rl.remaining, rl.reset_ms)

  if (!rl.allowed) {
    return NextResponse.json(models.err_response('Rate limit exceeded', 'RATE_LIMIT'), { status: 429, headers: hdrs })
  }

  // - verify session cookie - \\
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

  // - parse + validate (plan, months) against the server pricing table - \\
  let plan  : string
  let months: number
  try {
    const body = await req.json() as { plan?: unknown; months?: unknown }
    plan   = typeof body.plan === 'string' ? body.plan : ''
    months = typeof body.months === 'number' ? body.months : Number(body.months)
  } catch {
    return NextResponse.json(models.err_response('Invalid request body', 'BAD_REQUEST'), { status: 400, headers: hdrs })
  }

  const option = get_one_time_option(plan, months)
  if (!option) {
    return NextResponse.json(models.err_response('Unknown plan or term', 'INVALID_PLAN'), { status: 422, headers: hdrs })
  }

  const account = await account_registry.registry_by_uuid(account_uuid).catch(() => null)
  if (!account) {
    return NextResponse.json(models.err_response('Account not found', 'NOT_FOUND'), { status: 404, headers: hdrs })
  }

  // - referral adjustments (migration 120): a one-time referred-user discount + spendable store credit, - \\
  // - both derived SERVER-SIDE from the account so the client can't tamper the price. this first pass    - \\
  // - only sizes how much credit to REQUEST; the authoritative amount comes from the atomic reservation  - \\
  // - below (which is what kills the concurrent double-spend).                                           - \\
  const __want = compute_checkout_amount({
    base_usd        : option.price_usd,
    discount_pct    : account.first_purchase_discount_pct ?? 0,
    credit_cents    : account.referral_credit_cents ?? 0,
    max_credit_ratio: __referral_max_credit_ratio,
    min_charge_usd  : __referral_min_charge_usd,
  })

  // - purchase gate: upgrades are allowed any time (remaining days value-convert at grant), while    - \\
  // - same-tier extends + downgrades only open within EXTEND_WINDOW_DAYS of expiry. free + expired    - \\
  // - accounts purchase any time.                                                                     - \\
  const __now          = Math.floor(Date.now() / 1000)
  const __locked_until = plan_math.purchase_locked_until(account.plan as account_plan, option.plan, account.expiry_date_unix, __now)
  if (__locked_until !== null) {
    return NextResponse.json(
      models.err_response(
        `Extend is only available within ${plan_math.EXTEND_WINDOW_DAYS} days of expiry. Try again after ${new Date(__locked_until * 1000).toUTCString()}.`,
        'EXTEND_TOO_EARLY',
      ),
      { status: 403, headers: hdrs },
    )
  }

  // - ATOMIC reservation: claim the one-time discount + debit the store credit under a row lock, and   - \\
  // - charge EXACTLY what was reserved. two concurrent checkouts can no longer apply the same credit /  - \\
  // - discount twice (the old read-but-don't-debit path let a burst of orders each grab the full        - \\
  // - balance). released below if the PayPal order or the pending insert fails.                          - \\
  let __reserved: { discount_pct: number; credit_reserved: number } | null
  try {
    __reserved = await referral_reserve_checkout(account_uuid, __want.credit_applied_cents)
  } catch (err) {
    console.log(`[ - BILLING CREATE - ] reserve failed: ${(err as Error).message}`)
    return NextResponse.json(models.err_response('Could not start checkout', 'INTERNAL'), { status: 500, headers: hdrs })
  }
  if (!__reserved) {
    return NextResponse.json(models.err_response('Account not found', 'NOT_FOUND'), { status: 404, headers: hdrs })
  }

  const __reserved_ok  = __reserved
  const __base_cents   = Math.max(0, Math.round(option.price_usd * 100))
  const __pct          = Math.min(100, Math.max(0, __reserved_ok.discount_pct))
  const __after_disc   = Math.round(__base_cents * (1 - __pct / 100))
  const __final_cents  = Math.max(0, __after_disc - __reserved_ok.credit_reserved)
  const __final_usd    = __final_cents / 100
  const __release = (): Promise<void> =>
    referral_release_checkout(account_uuid, __reserved_ok.credit_reserved, __reserved_ok.discount_pct).catch(() => {})

  // - return the buyer to the SAME origin they're checking out from: the request origin in dev        - \\
  // - (localhost / LAN IP — whatever the browser used) so the session cookie is carried back and the  - \\
  // - capture step runs; the canonical public origin in production.                                    - \\
  const __origin    = env.env.is_production ? env.env.app_url : req.nextUrl.origin
  const pricing_url = `${__origin}/buy`

  // - create the order on PayPal. amount comes from the server-derived option, never the client. - \\
  let order: { status: number; ok: boolean; json: any }
  try {
    order = await paypal_fetch('/v2/checkout/orders', {
      method: 'POST',
      body  : {
        intent        : 'CAPTURE',
        purchase_units: [{
          reference_id: `${option.plan}_${option.months}m`,
          custom_id   : account_uuid,
          description : `Lua Aegis ${option.plan} — ${option.months} month${option.months > 1 ? 's' : ''}`,
          amount      : {
            currency_code: pricing_currency(),
            value        : amount_string(__final_usd),
          },
        }],
        application_context: {
          brand_name : 'Lua Aegis',
          user_action: 'PAY_NOW',
          return_url : `${pricing_url}?paypal=return`,
          cancel_url : `${pricing_url}?paypal=cancel`,
        },
      },
    })
  } catch (err) {
    await __release()
    console.log(`[ - BILLING CREATE - ] paypal error: ${(err as Error).message}`)
    return NextResponse.json(models.err_response('Payment provider unavailable', 'PROVIDER_ERROR'), { status: 502, headers: hdrs })
  }

  if (!order.ok || !order.json?.id) {
    await __release()
    console.log(`[ - BILLING CREATE - ] order create failed (${order.status})`)
    return NextResponse.json(models.err_response('Could not start checkout', 'PROVIDER_ERROR'), { status: 502, headers: hdrs })
  }

  const order_id    = order.json.id as string
  const approve_url = (order.json.links as { rel: string; href: string }[] | undefined)?.find(l => l.rel === 'approve')?.href ?? null

  // - record the intent BEFORE the user pays so the capture / webhook can reconcile against a         - \\
  // - server-known plan + term. failure here shouldn't strand a created order, but we do need the row  - \\
  // - for idempotency + grant — so surface a clear error and let the client retry.                     - \\
  try {
    await payment_create_pending({
      account_id          : account_uuid,
      type                : 'one_time',
      plan                : option.plan,
      months              : option.months,
      duration_days       : option.duration_days,
      amount_cents        : __final_cents,
      currency            : option.currency,
      order_id,
      credit_applied_cents: __reserved_ok.credit_reserved,
      discount_pct        : __pct,
      checkout_ip_prefix_hash,
    })
  } catch (err) {
    await __release()
    console.log(`[ - BILLING CREATE - ] pending insert failed: ${(err as Error).message}`)
    return NextResponse.json(models.err_response('Could not start checkout', 'INTERNAL'), { status: 500, headers: hdrs })
  }

  return NextResponse.json(models.ok_response({ order_id, approve_url }), { headers: hdrs })

}
