import { NextRequest, NextResponse } from 'next/server'
import * as models                   from '@/models'
import * as accounts                 from '@core/database/dal/accounts'
import type { account_plan }         from '@/models'
import { admin_gate }                from './_admin_auth'

const __plans: readonly account_plan[] = ['free', 'starter', 'pro', 'pro_plus', 'max']

/**
 * @description GET /api/v4/admin/accounts?plan=&limit=&offset= — paginated account list (internal/admin).
 * @param {NextRequest} req
 * @returns {Promise<NextResponse>} 200 { accounts, has_more, limit, offset } | 403 | 422 | 429 | 500
 */
export async function handle_admin_accounts_list(req: NextRequest): Promise<NextResponse> {

  const gate = admin_gate(req, 'admin_accounts_list')
  if (!gate.ok) return gate.response

  const sp       = req.nextUrl.searchParams
  const plan_raw = sp.get('plan')
  const plan     = plan_raw && (__plans as readonly string[]).includes(plan_raw) ? plan_raw as account_plan : undefined
  const limit    = Math.min(Math.max(parseInt(sp.get('limit') ?? '25', 10) || 25, 1), 100)
  const offset   = Math.max(parseInt(sp.get('offset') ?? '0', 10) || 0, 0)

  if (plan_raw && !plan) {
    return NextResponse.json(models.err_response('Invalid plan filter', 'VALIDATION'), { status: 422, headers: gate.hdrs })
  }

  try {

    const { rows, has_more } = await accounts.accounts_list({ plan, limit, offset })
    return NextResponse.json(models.ok_response({ accounts: rows, has_more, limit, offset }), { status: 200, headers: gate.hdrs })

  } catch (err) {

    console.log(`[ - ADMIN ACCOUNTS LIST - ] db error: ${(err as Error).message}`)
    return NextResponse.json(models.err_response('Internal server error', 'INTERNAL'), { status: 500, headers: gate.hdrs })

  }

}
