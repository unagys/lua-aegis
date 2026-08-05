import { NextRequest, NextResponse }  from 'next/server'
import { z }                           from 'zod'
import * as models                     from '@/models'
import * as rate_limit                 from '@core/security/rateLimit'
import * as request_guard              from '@core/security/requestGuard'
import * as referral_affiliates        from '@core/database/dal/referral_affiliates'
import * as referral_identity          from '@core/security/referral_identity'
import { encrypt_secret }              from '@core/crypto/secret_cipher'
import { __rl_api_public }             from '@/lib/constants'
import { __referral_affiliate_min_payout_cents } from '@/lib/referral/config'
import { referral_account_from_session } from './_auth'

const __source_url_schema = z.string().trim().url().max(500).refine(value => {

  const protocol = new URL(value).protocol
  return protocol === 'https:' || protocol === 'http:'

}, 'Source URL must use HTTP or HTTPS')

const __application_schema = z.object({
  primary_channel       : z.enum(['discord', 'youtube', 'tiktok', 'website', 'other']),
  source_url            : __source_url_schema.nullable().optional(),
  promotion_description : z.string().trim().min(40).max(1000),
  accepted_terms        : z.literal(true),
})

const __payout_schema = z.object({
  amount_cents: z.number().int().min(__referral_affiliate_min_payout_cents).max(1_000_000),
  paypal_email: z.string().trim().toLowerCase().email().max(254),
})

function __headers(req: NextRequest, bucket: string): { allowed: boolean; headers: Record<string, string> } {

  const ip = request_guard.get_client_ip(req)
  const rl = rate_limit.check_rate_limit(`${bucket}:${ip}`, __rl_api_public.window_ms, __rl_api_public.max)
  return {
    allowed: rl.allowed,
    headers: {
      ...rate_limit.rate_limit_headers(__rl_api_public.max, rl.remaining, rl.reset_ms),
      'Cache-Control': 'private, no-store',
    },
  }

}

/**
 * @description POST /api/v3/referrals/affiliate/apply.
 * @param {NextRequest} req
 * @returns {Promise<NextResponse>}
 */
export async function handle_referral_affiliate_apply(req: NextRequest): Promise<NextResponse> {

  const limited = __headers(req, 'referral_affiliate_apply')
  if (!limited.allowed) return NextResponse.json(models.err_response('Rate limit exceeded', 'RATE_LIMIT'), { status: 429, headers: limited.headers })

  const account_id = await referral_account_from_session(req)
  if (!account_id) return NextResponse.json(models.err_response('Unauthorized', 'UNAUTHORIZED'), { status: 401, headers: limited.headers })

  const guard = request_guard.guard_request(req, { max_body_kb: 16 })
  if (!guard.ok) return NextResponse.json(models.err_response('Invalid request', 'BAD_REQUEST'), { status: 400, headers: limited.headers })

  let input: z.infer<typeof __application_schema>
  try {
    input = __application_schema.parse(await req.json())
  } catch {
    return NextResponse.json(models.err_response('Check your application details and try again', 'VALIDATION_ERROR'), { status: 422, headers: limited.headers })
  }

  try {
    const result = await referral_affiliates.referral_affiliate_apply(account_id, {
      primary_channel       : input.primary_channel,
      source_url            : input.source_url ?? null,
      promotion_description : input.promotion_description,
    })
    if (!result.ok) {
      const status = result.reason === 'not_eligible' ? 403 : 409
      return NextResponse.json(models.err_response('This account cannot apply yet', String(result.reason ?? 'NOT_ELIGIBLE').toUpperCase()), { status, headers: limited.headers })
    }
    return NextResponse.json(models.ok_response({ status: result.status, cleared_customers: result.cleared }), { status: 201, headers: limited.headers })
  } catch (error) {
    console.log('[ - AFFILIATE APPLY - ] failed:', (error as Error).message)
    return NextResponse.json(models.err_response('Could not submit the application', 'INTERNAL'), { status: 500, headers: limited.headers })
  }

}

/**
 * @description GET /api/v3/referrals/affiliate/ledger.
 * @param {NextRequest} req
 * @returns {Promise<NextResponse>}
 */
export async function handle_referral_affiliate_ledger(req: NextRequest): Promise<NextResponse> {

  const limited = __headers(req, 'referral_affiliate_ledger')
  if (!limited.allowed) return NextResponse.json(models.err_response('Rate limit exceeded', 'RATE_LIMIT'), { status: 429, headers: limited.headers })

  const account_id = await referral_account_from_session(req)
  if (!account_id) return NextResponse.json(models.err_response('Unauthorized', 'UNAUTHORIZED'), { status: 401, headers: limited.headers })

  const before_raw = req.nextUrl.searchParams.get('before')
  const before     = before_raw && !Number.isNaN(Date.parse(before_raw)) ? new Date(before_raw).toISOString() : null
  const limit      = Math.min(50, Math.max(1, Number(req.nextUrl.searchParams.get('limit') ?? 20) || 20))

  try {
    const rows = await referral_affiliates.referral_cash_ledger_for(account_id, before, limit + 1)
    const more = rows.length > limit
    const page: models.referral_cash_ledger_page = {
      entries: rows.slice(0, limit).map(row => ({
        id           : row.id,
        kind         : row.kind,
        amount_cents : Number(row.amount_cents),
        reference    : row.ref,
        created_at   : row.created_at,
      })),
      next_before: more ? rows[limit - 1]?.created_at ?? null : null,
    }
    return NextResponse.json(models.ok_response(page), { headers: limited.headers })
  } catch (error) {
    console.log('[ - AFFILIATE LEDGER - ] failed:', (error as Error).message)
    return NextResponse.json(models.err_response('Could not load cash activity', 'INTERNAL'), { status: 500, headers: limited.headers })
  }

}

/**
 * @description POST /api/v3/referrals/affiliate/payouts.
 * @param {NextRequest} req
 * @returns {Promise<NextResponse>}
 */
export async function handle_referral_affiliate_payout(req: NextRequest): Promise<NextResponse> {

  const limited = __headers(req, 'referral_affiliate_payout')
  if (!limited.allowed) return NextResponse.json(models.err_response('Rate limit exceeded', 'RATE_LIMIT'), { status: 429, headers: limited.headers })

  const account_id = await referral_account_from_session(req)
  if (!account_id) return NextResponse.json(models.err_response('Unauthorized', 'UNAUTHORIZED'), { status: 401, headers: limited.headers })

  const guard = request_guard.guard_request(req, { max_body_kb: 8 })
  if (!guard.ok) return NextResponse.json(models.err_response('Invalid request', 'BAD_REQUEST'), { status: 400, headers: limited.headers })

  let input: z.infer<typeof __payout_schema>
  try {
    input = __payout_schema.parse(await req.json())
  } catch {
    return NextResponse.json(models.err_response('Enter a valid PayPal email and payout amount', 'VALIDATION_ERROR'), { status: 422, headers: limited.headers })
  }

  try {
    const result = await referral_affiliates.referral_payout_request(account_id, {
      amount_cents: input.amount_cents,
      encrypted   : encrypt_secret(input.paypal_email),
      hashed      : await referral_identity.referral_identity_hash(`paypal-email:${input.paypal_email}`),
      masked      : referral_identity.mask_email(input.paypal_email),
    })
    if (!result.ok) {
      return NextResponse.json(models.err_response('The payout could not be reserved', String(result.reason ?? 'PAYOUT_REJECTED').toUpperCase()), { status: 409, headers: limited.headers })
    }
    return NextResponse.json(models.ok_response({ payout_id: result.payout_id, status: 'pending' }), { status: 201, headers: limited.headers })
  } catch (error) {
    console.log('[ - AFFILIATE PAYOUT - ] failed:', (error as Error).message)
    return NextResponse.json(models.err_response('Could not request payout', 'INTERNAL'), { status: 500, headers: limited.headers })
  }

}
