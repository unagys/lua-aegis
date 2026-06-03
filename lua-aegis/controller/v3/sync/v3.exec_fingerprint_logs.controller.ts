import { NextRequest, NextResponse } from 'next/server'
import { accept_either_auth }        from '@core/security/accept_either_auth'
import { account_by_id }             from '@core/database/dal/accounts'
import * as exec_log                 from '@core/cache/exec_log'
import * as models                   from '@/models'

// - the ONE Discord id allowed to view the executor-fingerprint exec logs. operator-only — these     - \\
// - logs contain every user's hashed device id + executor + error reason across the whole platform.  - \\
const __ALLOWED_DISCORD_ID = '1118453649727823974'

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
  if (!account || account.discord_id !== __ALLOWED_DISCORD_ID) {
    return NextResponse.json(models.err_response('Forbidden', 'FORBIDDEN'), { status: 403, headers: hdrs })
  }

  const groups = await exec_log.read_grouped().catch(() => ({}))

  return NextResponse.json(
    models.ok_response({ groups }),
    { status: 200, headers: hdrs },
  )

}
