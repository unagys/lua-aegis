import { NextRequest, NextResponse } from 'next/server'
import * as models                   from '@/models'
import * as accounts                 from '@core/database/dal/accounts'
import { invalidate_ban_cache }      from '@core/security/ban_cache'
import { admin_gate, __discord_id_re } from './_admin_auth'

/**
 * @description POST /api/v4/admin/accounts/:discord_id/unban — lift a suspension (status → active).
 * @param {NextRequest} req
 * @param {{ discord_id: string }} params
 * @returns {Promise<NextResponse>} 200 { discord_id, status } | 403 | 404 | 422 | 429 | 500
 */
export async function handle_admin_account_unban(req: NextRequest, params: { discord_id: string }): Promise<NextResponse> {

  const gate = admin_gate(req, 'admin_account_unban')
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

    await accounts.account_update(account.id, { status: 'active', banned_at: null, ban_reason: null })

    // - drop the cached ban status so the next request reflects the unban without waiting on TTL. - \\
    await invalidate_ban_cache(account.id)

    return NextResponse.json(models.ok_response({
      discord_id: account.discord_id,
      status    : 'active',
    }), { status: 200, headers: gate.hdrs })

  } catch (err) {

    console.log(`[ - ADMIN ACCOUNT UNBAN - ] db error: ${(err as Error).message}`)
    return NextResponse.json(models.err_response('Internal server error', 'INTERNAL'), { status: 500, headers: gate.hdrs })

  }

}
