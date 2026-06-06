import { NextRequest, NextResponse } from 'next/server'
import { accept_either_auth }        from '@core/security/accept_either_auth'
import { account_by_id }             from '@core/database/dal/accounts'
import { redis_memory_stats,
         redis_session_stats,
         redis_keyspace_stats }      from '@core/cache/redis_stats'
import * as ws_registry             from '@core/realtime/ws_registry'
import * as exec_log                from '@core/cache/exec_log'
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

  const __now_s  = Math.floor(Date.now() / 1000)
  const __ws_ids = new Set(ws_registry.ws_session_ids())

  const [health, sessions, keyspace, __errs] = await Promise.all([
    redis_memory_stats(),
    redis_session_stats(__now_s, __ws_ids),
    redis_keyspace_stats(),
    exec_log.read_loader_errors().catch(() => []),
  ])

  // - total recorded loader kicks across all v9 endpoints (bounded by the errlog list length). - \\
  const total_kicks = __errs.length

  // - heartbeat errors only, privacy-trimmed to time + reason + 8-char session prefix. we deliberately - \\
  // - drop ip_hash / key_prefix / detail so nothing here can identify a user or leak a credential.     - \\
  const hb_errors = __errs
    .filter(__e => __e.endpoint === 'v9.heartbeat')
    .slice(0, 100)
    .map(__e => ({ ts: __e.ts, reason: __e.reason, session: __e.session_id ? __e.session_id.slice(0, 8) : null }))

  return NextResponse.json(
    models.ok_response({ health, sessions, keyspace, hb_errors, total_kicks }),
    { status: 200, headers: hdrs },
  )

}
