import { NextRequest, NextResponse } from 'next/server'
import * as models                   from '@/models'
import * as accounts                 from '@core/database/dal/accounts'
import { admin_gate, __discord_id_re } from './_admin_auth'

/**
 * @description GET /api/v4/admin/accounts/:discord_id — fetch one customer account (internal/admin).
 * @param {NextRequest} req
 * @param {{ discord_id: string }} params
 * @returns {Promise<NextResponse>} 200 { account } | 403 | 404 | 422 | 429 | 500
 */
export async function handle_admin_account_get(req: NextRequest, params: { discord_id: string }): Promise<NextResponse> {

  const gate = admin_gate(req, 'admin_account_get')
  if (!gate.ok) return gate.response

  const { discord_id } = params
  if (!discord_id || !__discord_id_re.test(discord_id)) {
    return NextResponse.json(models.err_response('Invalid discord_id', 'VALIDATION'), { status: 422, headers: gate.hdrs })
  }

  try {

    const account = await accounts.account_by_discord(discord_id)
    if (!account) {
      return NextResponse.json(models.err_response('Account not found', 'NOT_FOUND'), { status: 404, headers: gate.hdrs })
    }

    return NextResponse.json(models.ok_response({
      discord_id      : account.discord_id,
      username        : account.username,
      plan            : account.plan,
      status          : account.status,
      ban_reason      : account.ban_reason,
      banned_at       : account.banned_at,
      expiry_date_unix: account.expiry_date_unix,
      reg_date_unix   : account.reg_date_unix,
      server_region   : account.server_region,
    }), { status: 200, headers: gate.hdrs })

  } catch (err) {

    console.log(`[ - ADMIN ACCOUNT GET - ] db error: ${(err as Error).message}`)
    return NextResponse.json(models.err_response('Internal server error', 'INTERNAL'), { status: 500, headers: gate.hdrs })

  }

}
