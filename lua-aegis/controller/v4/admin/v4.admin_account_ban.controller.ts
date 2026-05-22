import { NextRequest, NextResponse } from 'next/server'
import { z }                         from 'zod'
import * as middleware               from '@core/security/requestGuard'
import * as models                   from '@/models'
import * as accounts                 from '@core/database/dal/accounts'
import { invalidate_ban_cache }      from '@core/security/ban_cache'
import { admin_gate, __discord_id_re } from './_admin_auth'

const __schema = z.object({
  reason: z.string().max(256).optional(),
})

/**
 * @description POST /api/v4/admin/accounts/:discord_id/ban — suspend an account. blocks its api_key
 *   (api_key_gate) + dashboard login until unbanned.
 * @param {NextRequest} req
 * @param {{ discord_id: string }} params
 * @returns {Promise<NextResponse>} 200 { discord_id, status, ban_reason } | 403 | 404 | 422 | 429 | 500
 */
export async function handle_admin_account_ban(req: NextRequest, params: { discord_id: string }): Promise<NextResponse> {

  const gate = admin_gate(req, 'admin_account_ban')
  if (!gate.ok) return gate.response

  const { discord_id } = params
  if (!discord_id || !__discord_id_re.test(discord_id)) {
    return NextResponse.json(models.err_response('Invalid discord_id', 'VALIDATION'), { status: 422, headers: gate.hdrs })
  }

  const guard = middleware.guard_request(req, { require_json: true })
  if (!guard.ok) {
    return NextResponse.json(models.err_response(guard.error, 'BAD_REQUEST'), { status: 400, headers: gate.hdrs })
  }

  let body: unknown
  try { body = await req.json() }
  catch { body = {} }

  const parsed = __schema.safeParse(body ?? {})
  if (!parsed.success) {
    return NextResponse.json(models.err_response(parsed.error.issues[0].message, 'VALIDATION'), { status: 422, headers: gate.hdrs })
  }

  const reason = parsed.data.reason ?? null

  try {

    const account = await accounts.account_by_discord(discord_id)
    if (!account) {
      return NextResponse.json(models.err_response('Account not found', 'NOT_FOUND'), { status: 404, headers: gate.hdrs })
    }

    await accounts.account_update(account.id, {
      status    : 'banned',
      banned_at : Math.floor(Date.now() / 1000),
      ban_reason: reason,
    })

    // - drop the cached ban status so the next dashboard/Bearer request sees the ban immediately - \\
    // - instead of waiting up to 60s for the cache TTL to expire.                                  - \\
    await invalidate_ban_cache(account.id)

    return NextResponse.json(models.ok_response({
      discord_id: account.discord_id,
      status    : 'banned',
      ban_reason: reason,
    }), { status: 200, headers: gate.hdrs })

  } catch (err) {

    console.log(`[ - ADMIN ACCOUNT BAN - ] db error: ${(err as Error).message}`)
    return NextResponse.json(models.err_response('Internal server error', 'INTERNAL'), { status: 500, headers: gate.hdrs })

  }

}
