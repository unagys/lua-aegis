import { NextRequest, NextResponse } from 'next/server'
import * as sessions_dal             from '@core/database/dal/sessions'
import * as loader_testing           from '@core/cache/loader_testing'
import * as exec_log                 from '@core/cache/exec_log'

// - POST /api/v9/tlog — loader-called verbose testing-log ingest for the operator "Loader" console.   - \\
// - plain JSON (NOT the v9 envelope): the body is the loader's own non-secret flow text, fire-and-     - \\
// - forget. admission requires a live session plus either global testing mode or server-stamped staged - \\
// - loader provenance. a hand-crafted out-of-scope POST can at worst add bounded noise to the operator  - \\
// - console when it already owns an admitted session; messages never reach a customer.                  - \\

const __MAX_LINES = 30
const __MAX_MSG   = 500
const __ALLOWED_LEVELS: ReadonlySet<string> = new Set(['info', 'warn', 'error'])

interface tlog_line { level?: string; tag?: string; message?: string }
interface tlog_body { session_id?: string; lines?: tlog_line[] }

/**
 * @description Allow telemetry for global testing mode or a server-marked staged-loader session.
 * @param {boolean} testing_enabled
 * @param {unknown} metadata
 * @returns {boolean}
 */
export function session_allows_tlog(testing_enabled: boolean, metadata: unknown): boolean {

  if (testing_enabled) return true
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) return false
  const __metadata = metadata as Record<string, unknown>
  return __metadata.verified_staged_loader === true
    && typeof __metadata.dev_loader_version === 'number'
    && Number.isSafeInteger(__metadata.dev_loader_version)
    && __metadata.dev_loader_version > 0
    && typeof __metadata.dev_loader_sha256 === 'string'
    && /^[0-9a-f]{64}$/.test(__metadata.dev_loader_sha256)

}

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

  const [cfg, session] = await Promise.all([
    loader_testing.get_testing_config().catch(() => null),
    sessions_dal.session_get(body.session_id).catch(() => null),
  ])
  const __testing_enabled = cfg?.enabled === true
  if (!session) return __testing_enabled ? __txt('! no_session', 401) : __txt('! testing_off', 403)
  if (!session_allows_tlog(__testing_enabled, session.metadata)) return __txt('! testing_off', 403)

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
