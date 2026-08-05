import { NextRequest, NextResponse } from 'next/server'
import * as models                   from '@/models'
import type { referral_overview,
              referral_leaderboard,
              referral_range }        from '@/models'
import * as rate_limit               from '@core/security/rateLimit'
import { __rl_api_public }           from '@/lib/constants'
import * as env                      from '@/lib/env'
import * as referrals                from '@core/database/dal/referrals'
import * as referral_affiliates      from '@core/database/dal/referral_affiliates'
import * as account_registry         from '@core/database/dal/account_registry'
import * as request_guard            from '@core/security/requestGuard'
import { referral_link,
         __referral_per_referral_credit_cents,
         __referral_per_referral_obf,
         __referral_new_user_bonus_obf,
         __referral_new_user_discount_pct,
         __referral_affiliate_required_customers,
         __referral_affiliate_commission_bps,
         __referral_affiliate_payment_limit,
         __referral_affiliate_maturation_days,
         __referral_affiliate_min_payout_cents,
         __referral_affiliate_reapply_days } from '@/lib/referral/config'
import { shape_milestones,
         shape_leaderboard_entries } from './_shape'
import { referral_account_from_session } from './_auth'

// - referral dashboard endpoints (GET only). session-authed via the __atmc__sess__ cookie — the       - \\
// - referral surface is always the caller's own. no CSRF: reads only.                                  - \\

const __leaderboard_size = 10
const __week_ms          = 7 * 24 * 60 * 60 * 1000

/**
 * @description absolute origin for building share links — canonical app_url in prod, request origin in dev.
 * @param {NextRequest} req
 * @returns {string}
 */
function __origin(req: NextRequest): string {

  return env.env.is_production ? env.env.app_url : req.nextUrl.origin

}

/**
 * @description GET /api/v3/referrals — the caller's referral overview: share link, stats, reward
 *   balances, and the reward rules. lazily generates the account's share code on first call.
 * @param {NextRequest} req
 * @returns {Promise<NextResponse>} 200 { ...referral_overview } | 401 | 429 | 500
 */
export async function handle_referral_overview(req: NextRequest): Promise<NextResponse> {

  const ip   = request_guard.get_client_ip(req)
  const rl   = rate_limit.check_rate_limit(`referral_overview:${ip}`, __rl_api_public.window_ms, __rl_api_public.max)
  const hdrs = rate_limit.rate_limit_headers(__rl_api_public.max, rl.remaining, rl.reset_ms)
  hdrs['Cache-Control'] = 'private, no-store'
  if (!rl.allowed) {
    return NextResponse.json(models.err_response('Rate limit exceeded', 'RATE_LIMIT'), { status: 429, headers: hdrs })
  }

  const account_id = await referral_account_from_session(req)
  if (!account_id) {
    return NextResponse.json(models.err_response('Unauthorized', 'UNAUTHORIZED'), { status: 401, headers: hdrs })
  }

  try {
    const [code, counts, account, affiliate] = await Promise.all([
      referrals.referral_ensure_code(account_id),
      referrals.referral_counts_for(account_id),
      account_registry.registry_by_uuid(account_id),
      referral_affiliates.referral_affiliate_snapshot_for(account_id),
    ])

    if (!code) {
      return NextResponse.json(models.err_response('Account not found', 'NOT_FOUND'), { status: 404, headers: hdrs })
    }

    const overview: referral_overview = {
      code,
      link                     : referral_link(__origin(req), code),
      referred_total           : counts.referred_total,
      qualified_count          : counts.qualified_count,
      pending_count            : counts.pending_count,
      credit_cents             : account?.referral_credit_cents ?? 0,
      obf_bonus                : account?.obf_bonus ?? 0,
      per_referral_credit_cents: __referral_per_referral_credit_cents,
      per_referral_obf         : __referral_per_referral_obf,
      new_user_bonus_obf       : __referral_new_user_bonus_obf,
      new_user_discount_pct    : __referral_new_user_discount_pct,
      milestones               : shape_milestones(counts.qualified_count),
      affiliate                : {
        status               : affiliate.affiliate?.status ?? 'standard',
        cleared_customers    : affiliate.cleared_customers,
        required_customers   : __referral_affiliate_required_customers,
        progress_pct         : Math.min(100, Math.round(affiliate.cleared_customers / __referral_affiliate_required_customers * 100)),
        eligible             : affiliate.cleared_customers >= __referral_affiliate_required_customers,
        can_apply            : affiliate.cleared_customers >= __referral_affiliate_required_customers
          && (!affiliate.affiliate || affiliate.affiliate.status === 'standard'
            || (affiliate.affiliate.status === 'rejected'
              && !!affiliate.affiliate.rejected_at
              && Date.now() >= new Date(affiliate.affiliate.rejected_at).getTime() + __referral_affiliate_reapply_days * 86_400_000)),
        applied_at           : affiliate.affiliate?.applied_at ?? null,
        reviewed_at          : affiliate.affiliate?.reviewed_at ?? null,
        rejected_at          : affiliate.affiliate?.rejected_at ?? null,
        reapply_at           : affiliate.affiliate?.rejected_at
          ? new Date(new Date(affiliate.affiliate.rejected_at).getTime() + __referral_affiliate_reapply_days * 86_400_000).toISOString()
          : null,
        commission_bps       : __referral_affiliate_commission_bps,
        payment_limit        : __referral_affiliate_payment_limit,
        maturation_days      : __referral_affiliate_maturation_days,
        minimum_payout_cents : __referral_affiliate_min_payout_cents,
      },
      cash                     : {
        pending_cents         : affiliate.pending_cents,
        matured_cents         : affiliate.matured_cents,
        quarantined_cents     : affiliate.quarantined_cents,
        reserved_cents        : affiliate.reserved_cents,
        paid_cents            : affiliate.paid_cents,
        balance_cents         : affiliate.balance_cents,
        lifetime_earned_cents : affiliate.lifetime_earned_cents,
        payout_email_masked   : affiliate.affiliate?.payout_email_masked ?? null,
      },
      credit_adjustment_cents  : Math.max(-(account?.referral_credit_cents ?? 0), 0),
    }

    return NextResponse.json(models.ok_response(overview), { headers: hdrs })
  } catch (e) {
    console.log('[ - REFERRAL - ] overview failed:', (e as Error).message)
    return NextResponse.json(models.err_response('Could not load referrals', 'INTERNAL'), { status: 500, headers: hdrs })
  }

}

/**
 * @description GET /api/v3/referrals/leaderboard?range=weekly|all_time — top referrers by qualified
 *   count, plus the caller's own entry when they're on the board.
 * @param {NextRequest} req
 * @returns {Promise<NextResponse>} 200 { ...referral_leaderboard } | 401 | 429 | 500
 */
export async function handle_referral_leaderboard(req: NextRequest): Promise<NextResponse> {

  const ip   = request_guard.get_client_ip(req)
  const rl   = rate_limit.check_rate_limit(`referral_lb:${ip}`, __rl_api_public.window_ms, __rl_api_public.max)
  const hdrs = rate_limit.rate_limit_headers(__rl_api_public.max, rl.remaining, rl.reset_ms)
  if (!rl.allowed) {
    return NextResponse.json(models.err_response('Rate limit exceeded', 'RATE_LIMIT'), { status: 429, headers: hdrs })
  }

  const account_id = await referral_account_from_session(req)
  if (!account_id) {
    return NextResponse.json(models.err_response('Unauthorized', 'UNAUTHORIZED'), { status: 401, headers: hdrs })
  }

  const range: referral_range = req.nextUrl.searchParams.get('range') === 'weekly' ? 'weekly' : 'all_time'

  try {
    // - weekly window start. Date.now() is fine in a request handler (not a workflow script). - \\
    const since_iso = range === 'weekly' ? new Date(Date.now() - __week_ms).toISOString() : null

    const rows   = await referrals.referral_leaderboard(since_iso, __leaderboard_size)
    const briefs = await referrals.referral_accounts_brief(rows.map(r => r.referrer_id))
    const entries = shape_leaderboard_entries(rows, briefs, account_id)

    const board: referral_leaderboard = {
      range,
      entries,
      you: entries.find(e => e.is_you) ?? null,
    }

    return NextResponse.json(models.ok_response(board), { headers: hdrs })
  } catch (e) {
    console.log('[ - REFERRAL - ] leaderboard failed:', (e as Error).message)
    return NextResponse.json(models.err_response('Could not load leaderboard', 'INTERNAL'), { status: 500, headers: hdrs })
  }

}
