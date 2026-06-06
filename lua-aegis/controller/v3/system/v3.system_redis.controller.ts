import { NextRequest, NextResponse } from 'next/server'
import { accept_either_auth }        from '@core/security/accept_either_auth'
import { account_by_id }             from '@core/database/dal/accounts'
import { redis_memory_stats,
         redis_session_stats }       from '@core/cache/redis_stats'
import * as models                   from '@/models'
import { __OPERATOR_DISCORD_ID }      from '@/lib/constants'

// - operator-only Redis tab REST. live health snapshot (memory / keys / persistence / eviction) plus  - \\
// - a SCAN-based session breakdown (active / preauth / kick-pending / expiring) and a capped live      - \\
// - session list for debugging. cookie-authed, operator-gated server-side. best-effort — never throws. - \\

/**
 * @description GET /api/v3/system/redis — operator Redis observability for the /sync/redis tab.
 * @param {NextRequest} req
 * @returns {Promise<NextResponse>} ok_response({ health, sessions }) or 403 for non-operator.
 */
export async function handle_system_redis(req: NextRequest): Promise<NextResponse> {

  const gate = await accept_either_auth(req, 'system_redis')
  if (!gate.ok) return gate.response
  const { account_id, hdrs } = gate

  const account = await account_by_id(account_id).catch(() => null)
  if (!account || account.discord_id !== __OPERATOR_DISCORD_ID) {
    return NextResponse.json(models.err_response('Forbidden', 'FORBIDDEN'), { status: 403, headers: hdrs })
  }

  const __now_s = Math.floor(Date.now() / 1000)
  const [health, sessions] = await Promise.all([
    redis_memory_stats(),
    redis_session_stats(__now_s),
  ])

  return NextResponse.json(
    models.ok_response({ health, sessions }),
    { status: 200, headers: hdrs },
  )

}
