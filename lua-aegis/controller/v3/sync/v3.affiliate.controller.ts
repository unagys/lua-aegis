import { NextRequest, NextResponse }   from 'next/server'
import { z }                            from 'zod'
import * as models                      from '@/models'
import * as request_guard               from '@core/security/requestGuard'
import * as rate_limit                  from '@core/security/rateLimit'
import * as account_registry            from '@core/database/dal/account_registry'
import * as referral_affiliates         from '@core/database/dal/referral_affiliates'
import { referral_account_from_session } from '@/controller/v3/referrals/_auth'
import { __OPERATOR_DISCORD_ID,
         __rl_api_public }              from '@/lib/constants'

const __action_schema = z.discriminatedUnion('action', [
  z.object({
    action    : z.enum(['approve', 'reject', 'suspend', 'reinstate']),
    account_id: z.string().uuid(),
    reason    : z.string().trim().max(500).default(''),
  }),
  z.object({
    action       : z.literal('release_commission'),
    commission_id: z.string().uuid(),
    reason       : z.string().trim().min(3).max(500),
  }),
  z.object({
    action      : z.literal('settle_payout'),
    payout_id   : z.string().uuid(),
    status      : z.enum(['paid', 'failed', 'reversed']),
    provider_ref: z.string().trim().max(240).default(''),
  }),
]).superRefine((input, context) => {

  if (input.action === 'settle_payout' && input.status === 'paid' && input.provider_ref.trim().length < 3) {
    context.addIssue({ code: 'custom', path: ['provider_ref'], message: 'A PayPal provider reference is required' })
  }
  if (['reject', 'suspend'].includes(input.action) && 'reason' in input && input.reason.trim().length < 3) {
    context.addIssue({ code: 'custom', path: ['reason'], message: 'A review reason is required' })
  }

})

async function __operator_gate(req: NextRequest): Promise<{ account_id: string; headers: Record<string, string> } | NextResponse> {

  const ip = request_guard.get_client_ip(req)
  const rl = rate_limit.check_rate_limit(`sync_affiliate:${ip}`, __rl_api_public.window_ms, __rl_api_public.max)
  const headers = rate_limit.rate_limit_headers(__rl_api_public.max, rl.remaining, rl.reset_ms)
  headers['Cache-Control'] = 'private, no-store'
  if (!rl.allowed) return NextResponse.json(models.err_response('Rate limit exceeded', 'RATE_LIMIT'), { status: 429, headers })

  const account_id = await referral_account_from_session(req)
  if (!account_id) return NextResponse.json(models.err_response('Unauthorized', 'UNAUTHORIZED'), { status: 401, headers })

  const account = await account_registry.registry_by_uuid(account_id).catch(() => null)
  if (!account || account.discord_id !== __OPERATOR_DISCORD_ID) {
    return NextResponse.json(models.err_response('Forbidden', 'FORBIDDEN'), { status: 403, headers })
  }
  return { account_id, headers }

}

/**
 * @description GET /api/v3/sync/affiliate for the operator review and payout queue.
 * @param {NextRequest} req
 * @returns {Promise<NextResponse>}
 */
export async function handle_affiliate_operator_get(req: NextRequest): Promise<NextResponse> {

  const gate = await __operator_gate(req)
  if (gate instanceof NextResponse) return gate

  try {
    return NextResponse.json(models.ok_response(await referral_affiliates.referral_operator_queue()), { headers: gate.headers })
  } catch (error) {
    console.log('[ - AFFILIATE OPERATOR - ] queue failed:', (error as Error).message)
    return NextResponse.json(models.err_response('Could not load affiliate operations', 'INTERNAL'), { status: 500, headers: gate.headers })
  }

}

/**
 * @description PATCH /api/v3/sync/affiliate for status, quarantine, and payout transitions.
 * @param {NextRequest} req
 * @returns {Promise<NextResponse>}
 */
export async function handle_affiliate_operator_patch(req: NextRequest): Promise<NextResponse> {

  const gate = await __operator_gate(req)
  if (gate instanceof NextResponse) return gate

  const guard = request_guard.guard_request(req, { max_body_kb: 16 })
  if (!guard.ok) return NextResponse.json(models.err_response('Invalid request', 'BAD_REQUEST'), { status: 400, headers: gate.headers })

  let input: z.infer<typeof __action_schema>
  try {
    input = __action_schema.parse(await req.json())
  } catch {
    return NextResponse.json(models.err_response('Invalid operator action', 'VALIDATION_ERROR'), { status: 422, headers: gate.headers })
  }

  try {
    let result: { ok: boolean; reason?: string; status?: string }
    if (input.action === 'release_commission') {
      result = await referral_affiliates.referral_commission_release(input.commission_id, gate.account_id, input.reason)
    } else if (input.action === 'settle_payout') {
      result = await referral_affiliates.referral_payout_settle(input.payout_id, input.status, input.provider_ref, gate.account_id)
    } else {
      result = await referral_affiliates.referral_affiliate_review(input.account_id, gate.account_id, input.action, input.reason)
    }

    if (!result.ok) {
      return NextResponse.json(models.err_response('The operator action was rejected', String(result.reason ?? 'INVALID_TRANSITION').toUpperCase()), { status: 409, headers: gate.headers })
    }
    return NextResponse.json(models.ok_response(result), { headers: gate.headers })
  } catch (error) {
    console.log('[ - AFFILIATE OPERATOR - ] action failed:', (error as Error).message)
    return NextResponse.json(models.err_response('Could not complete the operator action', 'INTERNAL'), { status: 500, headers: gate.headers })
  }

}
