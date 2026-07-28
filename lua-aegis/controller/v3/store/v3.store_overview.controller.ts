import { NextRequest, NextResponse }      from 'next/server'
import * as rate_limit                    from '@core/security/rateLimit'
import * as middleware                    from '@core/security/requestGuard'
import * as models                        from '@/models'
import { __rl_api_public }                from '@/lib/constants'
import { require_account_scope_permission } from '@core/security/workspace_access'
import { workspace_error_response }       from '@/controller/v3/workspaces/v3.workspace_helpers'
import { store_orders_by_account,
         store_orders_count_by_account }  from '@core/database/dal/store'

// - GET /api/v3/store/overview — the Sales tab. headline counts + the most recent orders for the account. - \\
// - test orders (preview session / sandbox gateway) are listed but NEVER counted: a rehearsal that adds   - \\
// - to revenue makes the number worthless.                                                                 - \\

/**
 * @description build the Sales snapshot for the authed account.
 * @param {NextRequest} req
 * @returns {Promise<NextResponse>}
 */
export async function handle_store_overview(req: NextRequest): Promise<NextResponse> {

  const ip   = middleware.get_client_ip(req)
  const rl   = rate_limit.check_rate_limit(`store_overview:${ip}`, __rl_api_public.window_ms, __rl_api_public.max)
  const hdrs = rate_limit.rate_limit_headers(__rl_api_public.max, rl.remaining, rl.reset_ms)
  if (!rl.allowed) {
    return NextResponse.json(models.err_response('Rate limit exceeded', 'RATE_LIMIT'), { status: 429, headers: hdrs })
  }

  let owner_id: string
  try { owner_id = (await require_account_scope_permission(req, 'projects_view')).owner_id }
  catch (error) { return workspace_error_response(error, hdrs) }

  // - pending_capacity counts as an ISSUE, not as pending: the buyer already paid and got no key because - \\
  // - the plan's key cap was full. it needs the owner to act, so it must not hide behind 'just waiting'.  - \\
  const [orders, sales, pending, failed] = await Promise.all([
    store_orders_by_account(owner_id, 100).catch(() => []),
    store_orders_count_by_account(owner_id, ['completed'], false).catch(() => 0),
    store_orders_count_by_account(owner_id, ['pending'], false).catch(() => 0),
    store_orders_count_by_account(owner_id, ['failed', 'refunded', 'pending_capacity'], false).catch(() => 0),
  ])

  const test_sales = await store_orders_count_by_account(owner_id, ['completed'], true).catch(() => 0)

  const revenue_cents = orders
    .filter(o => o.status === 'completed' && o.amount_cents && !o.is_test)
    .reduce((sum, o) => sum + (o.amount_cents ?? 0), 0)

  // - revenue grouped per currency — a store can sell in IDR and USD at once. - \\
  const revenue_by_currency: Record<string, number> = {}
  for (const o of orders) {
    if (o.status !== 'completed' || !o.amount_cents || o.is_test) continue
    const ccy = (o.currency ?? 'USD').toUpperCase()
    revenue_by_currency[ccy] = (revenue_by_currency[ccy] ?? 0) + o.amount_cents
  }

  return NextResponse.json(models.ok_response({
    stats : { sales, pending, failed, revenue_cents, revenue_by_currency, test_sales },
    orders: orders.map(o => ({
      id              : o.id,
      order_ref       : o.order_ref,      // - so the owner can match a row to a gateway transaction when debugging - \\
      gateway         : o.gateway,
      label           : o.label,
      buyer_discord_id: o.buyer_discord_id,
      amount_cents    : o.amount_cents,
      currency        : o.currency,
      status          : o.status,
      source          : o.source,
      is_test         : o.is_test === true,
      created_at      : o.created_at,
      updated_at      : o.updated_at,
    })),
  }), { headers: hdrs })

}
