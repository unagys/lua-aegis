import { NextRequest, NextResponse } from 'next/server'
import { accept_either_auth }        from '@core/security/accept_either_auth'
import { account_by_id }             from '@core/database/dal/accounts'
import * as exec_log                 from '@core/cache/exec_log'
import * as models                   from '@/models'
import { __OPERATOR_DISCORD_ID }      from '@/lib/constants'

/**
 * @description GET /api/v3/sync/executor-fingerprinting/logs — operator-only (single discord_id).
 *   returns every executor's recent exec-log entries grouped by `<name>-fingerprint` header,
 *   newest-first. polled by the dashboard for live auto-update.
 * @param {NextRequest} req
 * @returns {Promise<NextResponse>}
 */
export async function handle_exec_fingerprint_logs(req: NextRequest): Promise<NextResponse> {

  const gate = await accept_either_auth(req, 'exec_fp_logs')
  if (!gate.ok) return gate.response
  const { account_id, hdrs } = gate

  // - operator gate: resolve the logged-in account, allow ONLY the single permitted discord_id. - \\
  const account = await account_by_id(account_id).catch(() => null)
  if (!account || account.discord_id !== __OPERATOR_DISCORD_ID) {
    return NextResponse.json(models.err_response('Forbidden', 'FORBIDDEN'), { status: 403, headers: hdrs })
  }

  const [groups, errors] = await Promise.all([
    exec_log.read_grouped().catch(() => ({})),
    exec_log.read_loader_errors().catch(() => []),
  ])

  return NextResponse.json(
    models.ok_response({ groups, errors }),
    { status: 200, headers: hdrs },
  )

}
