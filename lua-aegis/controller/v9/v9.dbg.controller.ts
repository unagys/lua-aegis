import { NextRequest, NextResponse } from 'next/server'
import * as sessions_dal             from '@core/database/dal/sessions'
import * as loader_debug             from '@core/database/dal/loader_debug_daily'

// - POST /api/v9/dbg — loader daily-debug beacon ingest. plain JSON (NOT the v9 envelope): the body is - \\
// - non-secret flow telemetry, fire-and-forget from the loader post-handoff. gating is a sanity gate,  - \\
// - not full auth: the session must exist. the loader only POSTs here when /init returned              - \\
// - __daily_debug=true (server already scoped eligibility to ~1x/day/user there), so a hand-crafted    - \\
// - out-of-scope POST can at worst upsert one bounded row into today's report — never reaches a client. - \\

const __MAX_EXECUTOR = 40
const __MAX_SCRIPT   = 80
const __MAX_LOAD_S   = 3600

interface dbg_body { session_id?: string; executor?: string; load_s?: number; script?: string; fps_min?: number; fps_avg?: number }

/**
 * @description ingest one daily-debug beacon for an existing session and upsert it into
 *   loader_debug_daily (dedup one row per subject per WIB day). returns plain text; the loader ignores it.
 * @param {NextRequest} req
 * @returns {Promise<NextResponse>}
 */
export async function handle_v9_dbg(req: NextRequest): Promise<NextResponse> {

  const __txt = (s: string, status: number) => new NextResponse(s, { status, headers: { 'content-type': 'text/plain; charset=utf-8' } })

  const body = (await req.json().catch(() => null)) as dbg_body | null
  if (!body || typeof body.session_id !== 'string' || body.session_id.length === 0) {
    return __txt('! bad_request', 400)
  }

  // - session must exist (sanity gate against random spam). session_get filters on expires_at > now. - \\
  const session = await sessions_dal.session_get(body.session_id).catch(() => null)
  if (!session) return __txt('! no_session', 401)

  // - subject_key MUST match what v9.auth_init computed for the __daily_debug flag, else dedup breaks: - \\
  // -   whitelisted → 'u:<user_id>'  (stable, present on the session row)                              - \\
  // -   FFA         → 'd:<script_id>:<hwid>'  (no user_id; key by device fingerprint)                  - \\
  const __hwid    = session.bound_hwid_hash ?? session.hwid_hash ?? '0'
  const __subject = session.user_id
    ? `u:${session.user_id}`
    : `d:${session.script_id ?? '0'}:${__hwid}`

  const __executor = typeof body.executor === 'string' && body.executor.length > 0
    ? body.executor.slice(0, __MAX_EXECUTOR)
    : 'Unknown'

  const __load_s = typeof body.load_s === 'number' && Number.isFinite(body.load_s)
    ? Math.min(Math.max(body.load_s, 0), __MAX_LOAD_S)
    : 0

  const __script_name = typeof body.script === 'string' && body.script.length > 0
    ? body.script.slice(0, __MAX_SCRIPT)
    : null

  // - FPS samples captured by the loader during load (RenderStepped). clamp to a sane 0-240 window; a - \\
  // - non-number means the executor / build did not report FPS → null (report treats it as no-sample). - \\
  const __fps = (v: unknown): number | null =>
    typeof v === 'number' && Number.isFinite(v) ? Math.min(Math.max(v, 0), 240) : null
  const __fps_min = __fps(body.fps_min)
  const __fps_avg = __fps(body.fps_avg)

  await loader_debug.record_debug_beacon({
    day        : loader_debug.wib_day(),
    subject_key: __subject,
    session_id : body.session_id,
    project_id : session.project_id ?? null,
    script_id  : session.script_id  ?? null,
    user_id    : session.user_id    ?? null,
    executor   : __executor,
    load_s     : __load_s,
    fps_min    : __fps_min,
    fps_avg    : __fps_avg,
    script_name: __script_name,
  }).catch(() => {})

  return __txt('ok', 200)

}
