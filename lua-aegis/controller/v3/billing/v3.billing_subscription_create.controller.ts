import { NextRequest, NextResponse }  from 'next/server'
import * as jose                      from 'jose'
import * as rate_limit                from '@core/security/rateLimit'
import * as middleware                from '@core/security/requestGuard'
import * as models                    from '@/models'
import { __rl_api_public }            from '@/lib/constants'
import * as env                       from '@/lib/env'
import { paypal_fetch }               from '@/lib/paypal/client'
import { is_billable_plan,
         plan_monthly_usd,
         subscription_cycle_days,
         pricing_currency }           from '@/lib/pricing'
import { payment_create_pending }     from '@core/database/dal/payments'
import { referral_reserve_checkout,
         referral_release_checkout }  from '@core/database/dal/referrals'
import * as account_registry          from '@core/database/dal/account_registry'
import * as plan_math                 from '@/lib/billing/plan_math'
import type { billable_plan }         from '@/lib/pricing'
import type { account_plan }          from '@/models'
import * as referral_identity         from '@core/security/referral_identity'

// - POST /api/v3/billing/subscription/create — start a recurring PayPal subscription for a plan.      - \\
// - requires a PayPal billing Plan pre-created for each tier, its id supplied via env. until those are - \\
// - configured the endpoint returns 501 so the one-time flow ships without blocking on subscriptions.  - \\

// - env var holding the PayPal billing-plan id per tier. set after creating the Product + Plans in the - \\
// - PayPal dashboard (or via the /v1/billing/plans API).                                                - \\
const __PLAN_ENV: Record<billable_plan, string> = {
  pro     : 'PAYPAL_PLAN_PRO',
  pro_plus: 'PAYPAL_PLAN_PRO_PLUS',
  max     : 'PAYPAL_PLAN_MAX',
}

const __referral_plan_env: Record<billable_plan, string> = {
  pro     : 'PAYPAL_PLAN_PRO_REFERRAL',
  pro_plus: 'PAYPAL_PLAN_PRO_PLUS_REFERRAL',
  max     : 'PAYPAL_PLAN_MAX_REFERRAL',
}

/**
 * @description create a PayPal subscription for the caller's account against the configured billing
 *   plan for the requested tier, and record a pending subscription payment row (so webhook cycles can
 *   resolve the account + plan). session-authed.
 * @param {NextRequest} req
 * @returns {NextResponse} 200 { subscription_id, approve_url } | 401 | 422 | 429 | 501 | 502
 */
export async function handle_billing_subscription_create(req: NextRequest): Promise<NextResponse> {

  const ip   = middleware.get_client_ip(req)
  const checkout_ip_prefix_hash = await referral_identity.referral_ip_prefix_hash(ip)
  const rl   = rate_limit.check_rate_limit(`billing_sub:${ip}`, __rl_api_public.window_ms, __rl_api_public.max)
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

  let plan: string
  try {
    const body = await req.json() as { plan?: unknown }
    plan       = typeof body.plan === 'string' ? body.plan : ''
  } catch {
    return NextResponse.json(models.err_response('Invalid request body', 'BAD_REQUEST'), { status: 400, headers: hdrs })
  }

  if (!is_billable_plan(plan)) {
    return NextResponse.json(models.err_response('Unknown plan', 'INVALID_PLAN'), { status: 422, headers: hdrs })
  }

  const account = await account_registry.registry_by_uuid(account_uuid).catch(() => null)
  if (!account) {
    return NextResponse.json(models.err_response('Account not found', 'NOT_FOUND'), { status: 404, headers: hdrs })
  }

  // - purchase gate — same rule as the one-time checkout: upgrades open any time, extends gated. - \\
  const __now          = Math.floor(Date.now() / 1000)
  const __locked_until = plan_math.purchase_locked_until(account.plan as account_plan, plan, account.expiry_date_unix, __now)
  if (__locked_until !== null) {
    return NextResponse.json(
      models.err_response(
        `Extend is only available within ${plan_math.EXTEND_WINDOW_DAYS} days of expiry. Try again after ${new Date(__locked_until * 1000).toUTCString()}.`,
        'EXTEND_TOO_EARLY',
      ),
      { status: 403, headers: hdrs },
    )
  }

  let __reserved: { discount_pct: number; credit_reserved: number } = { discount_pct: 0, credit_reserved: 0 }
  if ((account.first_purchase_discount_pct ?? 0) > 0) {
    try {
      const reservation = await referral_reserve_checkout(account_uuid, 0)
      if (!reservation) {
        return NextResponse.json(models.err_response('Account not found', 'NOT_FOUND'), { status: 404, headers: hdrs })
      }
      __reserved = reservation
    } catch (err) {
      console.log(`[ - BILLING SUB - ] reserve failed: ${(err as Error).message}`)
      return NextResponse.json(models.err_response('Could not start subscription', 'INTERNAL'), { status: 500, headers: hdrs })
    }
  }

  const __release = (): Promise<void> => __reserved.discount_pct > 0
    ? referral_release_checkout(account_uuid, 0, __reserved.discount_pct).catch(() => {})
    : Promise.resolve()
  const __plan_env_name = __reserved.discount_pct > 0 ? __referral_plan_env[plan] : __PLAN_ENV[plan]
  const paypal_plan_id  = process.env[__plan_env_name] ?? ''
  if (!paypal_plan_id) {
    await __release()
    const message = __reserved.discount_pct > 0
      ? 'Referral subscriptions are not available yet. Use one-time checkout to keep your discount.'
      : 'Subscriptions are not available yet'
    return NextResponse.json(models.err_response(message, 'NOT_CONFIGURED'), { status: 501, headers: hdrs })
  }

  // - return the buyer to the SAME origin they're subscribing from (request origin in dev, canonical  - \\
  // - public origin in prod) so the session cookie is carried back on return.                          - \\
  const __origin    = env.env.is_production ? env.env.app_url : req.nextUrl.origin
  const pricing_url = `${__origin}/buy`

  let sub: { status: number; ok: boolean; json: any }
  try {
    sub = await paypal_fetch('/v1/billing/subscriptions', {
      method: 'POST',
      body  : {
        plan_id  : paypal_plan_id,
        custom_id: account_uuid,
        application_context: {
          brand_name  : 'Lua Aegis',
          user_action : 'SUBSCRIBE_NOW',
          return_url  : `${pricing_url}?paypal=sub_return`,
          cancel_url  : `${pricing_url}?paypal=cancel`,
          shipping_preference: 'NO_SHIPPING',
        },
      },
    })
  } catch (err) {
    await __release()
    console.log(`[ - BILLING SUB - ] paypal error: ${(err as Error).message}`)
    return NextResponse.json(models.err_response('Payment provider unavailable', 'PROVIDER_ERROR'), { status: 502, headers: hdrs })
  }

  if (!sub.ok || !sub.json?.id) {
    await __release()
    console.log(`[ - BILLING SUB - ] subscription create failed (${sub.status})`)
    return NextResponse.json(models.err_response('Could not start subscription', 'PROVIDER_ERROR'), { status: 502, headers: hdrs })
  }

  const subscription_id = sub.json.id as string
  const approve_url     = (sub.json.links as { rel: string; href: string }[] | undefined)?.find(l => l.rel === 'approve')?.href ?? null

  try {
    const __recurring_cents = Math.round(plan_monthly_usd(plan) * 100)
    const __first_cents     = Math.round(__recurring_cents * (1 - __reserved.discount_pct / 100))
    await payment_create_pending({
      account_id   : account_uuid,
      type         : 'subscription',
      plan,
      months       : null,
      duration_days: subscription_cycle_days(),
      amount_cents : __first_cents,
      recurring_amount_cents: __recurring_cents,
      currency     : pricing_currency(),
      subscription_id,
      discount_pct : __reserved.discount_pct,
      checkout_ip_prefix_hash,
    })
  } catch (err) {
    await __release()
    console.log(`[ - BILLING SUB - ] pending insert failed: ${(err as Error).message}`)
    return NextResponse.json(models.err_response('Could not start subscription', 'INTERNAL'), { status: 500, headers: hdrs })
  }

  return NextResponse.json(models.ok_response({ subscription_id, approve_url }), { headers: hdrs })

}
