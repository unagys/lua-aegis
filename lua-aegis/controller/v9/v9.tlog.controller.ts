import { NextRequest, NextResponse } from 'next/server'
import * as sessions_dal             from '@core/database/dal/sessions'
import * as loader_testing           from '@core/cache/loader_testing'
import * as exec_log                 from '@core/cache/exec_log'

// - POST /api/v9/tlog — loader-called verbose testing-log ingest for the operator "Loader" console.   - \\
// - plain JSON (NOT the v9 envelope): the body is the loader's own non-secret flow text, fire-and-     - \\
// - forget. gating is a sanity gate, not full auth: testing must be ON globally + the session must     - \\
// - exist. the loader only POSTs here when /init returned __testing_mode=true (server already scoped   - \\
// - the session there), so a hand-crafted out-of-scope POST can at worst add bounded noise to the      - \\
// - operator's own console (capped below) — never reaches a customer.                                   - \\

const __MAX_LINES = 30
const __MAX_MSG   = 500
const __ALLOWED_LEVELS: ReadonlySet<string> = new Set(['info', 'warn', 'error'])

interface tlog_line { level?: string; tag?: string; message?: string }
interface tlog_body { session_id?: string; lines?: tlog_line[] }

/**
 * @description ingest a batch of verbose loader-flow lines for a testing-mode session and fan them into
 *   the testlog stream (→ operator console via /ws/exec-logs). returns plain text; the loader ignores it.
 * @param {NextRequest} req
 * @returns {Promise<NextResponse>}
 */
export async function handle_tlog(req: NextRequest): Promise<NextResponse> {

  const __txt = (s: string, status: number) => new NextResponse(s, { status, headers: { 'content-type': 'text/plain; charset=utf-8' } })

  const body = (await req.json().catch(() => null)) as tlog_body | null
  if (!body || typeof body.session_id !== 'string' || !Array.isArray(body.lines)) {
    return __txt('! bad_request', 400)
  }

  // - testing must be on globally (cheap, cached). - \\
  const cfg = await loader_testing.get_testing_config().catch(() => null)
  if (!cfg || !cfg.enabled) return __txt('! testing_off', 403)

  // - session must exist (sanity gate against random spam). - \\
  const session = await sessions_dal.session_get(body.session_id).catch(() => null)
  if (!session) return __txt('! no_session', 401)

  for (const __l of body.lines.slice(0, __MAX_LINES)) {
    if (!__l || typeof __l.message !== 'string' || __l.message.length === 0) continue
    const __level = typeof __l.level === 'string' && __ALLOWED_LEVELS.has(__l.level)
      ? (__l.level as 'info' | 'warn' | 'error')
      : 'info'
    exec_log.record_test({
      session_id: body.session_id,
      level     : __level,
      tag       : typeof __l.tag === 'string' && __l.tag.length > 0 ? __l.tag.slice(0, 40) : 'loader',
      message   : __l.message.slice(0, __MAX_MSG),
    })
  }

  return __txt('ok', 200)

}
