import { NextRequest, NextResponse } from 'next/server'
import * as sessions_dal             from '@core/database/dal/sessions'
import * as loader_debug             from '@core/database/dal/loader_debug_daily'
import * as projects_dal             from '@core/database/dal/projects'
import * as dbg_cache                from '@core/cache/loader_debug_cache'
import { clean_phases }              from '@/lib/loader_phases'

// - POST /api/v9/dbg — loader daily-debug beacon ingest. plain JSON (NOT the v9 envelope): the body is - \\
// - non-secret flow telemetry, fire-and-forget from the loader post-handoff. gating is a sanity gate,  - \\
// - not full auth: the session must exist. the loader only POSTs here when /init returned              - \\
// - __daily_debug=true (server already scoped eligibility to ~1x/day/user there), so a hand-crafted    - \\
// - out-of-scope POST can at worst upsert one bounded row into today's report — never reaches a client. - \\
// -                                                                                                     - \\
// - Storage is two-tier: Postgres keeps one archival row per subject per WIB day (unique constraint),    - \\
// - Redis keeps every session as a sample so the report's percentiles describe real spread. Redis is     - \\
// - strictly additive — when it is unavailable the PG path is unchanged.                                 - \\

const __MAX_EXECUTOR = 40
const __MAX_SCRIPT   = 80
const __MAX_LOAD_S   = 3600

interface dbg_body {
  session_id  ?: string
  executor    ?: string
  load_s      ?: number
  loader_s    ?: number
  script      ?: string
  fps_min     ?: number
  fps_avg     ?: number
  fps_post_min?: number
  fps_post_avg?: number
  phases      ?: Record<string, unknown>
}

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

  // - loader-only time (stopped at handoff). older loader builds don't send it — fall back to load_s   - \\
  // - so the report stays populated during the artifact rollout.                                       - \\
  const __loader_s = typeof body.loader_s === 'number' && Number.isFinite(body.loader_s)
    ? Math.min(Math.max(body.loader_s, 0), __MAX_LOAD_S)
    : __load_s

  const __script_name = typeof body.script === 'string' && body.script.length > 0
    ? body.script.slice(0, __MAX_SCRIPT)
    : null

  // - FPS samples captured by the loader during load (RenderStepped). clamp to a sane 0-240 window; a - \\
  // - non-number means the executor / build did not report FPS → null (report treats it as no-sample). - \\
  const __fps = (v: unknown): number | null =>
    typeof v === 'number' && Number.isFinite(v) ? Math.min(Math.max(v, 0), 240) : null
  // - fps_min / fps_avg are the PRE-handoff baseline (before the customer script ran); fps_post_* is - \\
  // - the same measurement after it ran. an older loader sends only the first pair → post stays null.  - \\
  const __fps_min      = __fps(body.fps_min)
  const __fps_avg      = __fps(body.fps_avg)
  const __fps_post_min = __fps(body.fps_post_min)
  const __fps_post_avg = __fps(body.fps_post_avg)
  const __phases       = clean_phases(body.phases)

  // - the loader never populates ctx.script_name, so the report's executed-script ledger came out empty. - \\
  // - resolve it from the session's script_id instead — server-side, no loader rebuild needed.           - \\
  // - owner-controlled text, so apply the same length clamp as the body field before it reaches a report. - \\
  const __resolved_name = __script_name
    ?? (session.script_id
      ? await projects_dal.script_by_id(session.script_id)
          .then(__s => (__s?.name ? __s.name.slice(0, __MAX_SCRIPT) : null))
          .catch(() => null)
      : null)

  const __day = loader_debug.wib_day()

  // - Redis hot store: keyed per session (not per day), capped per subject. claim first so a re-beacon - \\
  // - of the same subject beyond the cap is dropped before it costs a write.                           - \\
  if (await dbg_cache.claim_sample_slot(__subject, __day).catch(() => false)) {
    dbg_cache.record_sample(__day, {
      ts         : Date.now(),
      session_id : body.session_id,
      subject_key: __subject,
      project_id : session.project_id ?? null,
      script_id  : session.script_id  ?? null,
      user_id    : session.user_id    ?? null,
      executor   : __executor,
      load_s     : __load_s,
      loader_s   : __loader_s,
      fps_min    : __fps_min,
      fps_avg    : __fps_avg,
      script_name: __resolved_name,
    })
  }

  await loader_debug.record_debug_beacon({
    day         : __day,
    subject_key : __subject,
    session_id  : body.session_id,
    project_id  : session.project_id ?? null,
    script_id   : session.script_id  ?? null,
    user_id     : session.user_id    ?? null,
    executor    : __executor,
    load_s      : __load_s,
    fps_min     : __fps_min,
    fps_avg     : __fps_avg,
    script_name : __resolved_name,
    // - perf split (migration 132). loader_s was already parsed for the Redis sample but never       - \\
    // - persisted, so day-over-day history only existed for as long as Redis kept it.                - \\
    loader_s    : __loader_s,
    fps_post_min: __fps_post_min,
    fps_post_avg: __fps_post_avg,
    phases      : __phases,
  }).catch(() => {})

  return __txt('ok', 200)

}
