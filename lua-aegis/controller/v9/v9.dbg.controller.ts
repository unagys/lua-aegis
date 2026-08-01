import { NextRequest, NextResponse } from 'next/server'
import * as sessions_dal             from '@core/database/dal/sessions'
import * as loader_debug             from '@core/database/dal/loader_debug_daily'
import * as projects_dal             from '@core/database/dal/projects'
import * as dbg_cache                from '@core/cache/loader_debug_cache'
import { clean_phases }              from '@/lib/loader_phases'

// - the standalone endpoint remains for older loaders. current loaders carry the same bounded snapshot - \
// - through an authenticated HTTP heartbeat or live WebSocket frame instead of a separate request.      - \

const __max_executor = 40
const __max_script   = 80
const __max_load_s   = 3600

type __debug_session = NonNullable<Awaited<ReturnType<typeof sessions_dal.session_get>>>

export interface v9_debug_snapshot {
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
 * @description validate and persist one daily loader-debug snapshot received through any transport.
 * @param {string} session_id authenticated or endpoint-validated session identifier
 * @param {__debug_session} session active session associated with the snapshot
 * @param {v9_debug_snapshot} body untrusted bounded telemetry fields from the loader
 * @returns {Promise<void>}
 */
export async function record_v9_debug_snapshot(

  session_id: string,
  session   : __debug_session,
  body      : v9_debug_snapshot,

): Promise<void> {

  const __hwid    = session.bound_hwid_hash ?? session.hwid_hash ?? '0'
  const __subject = session.user_id
    ? `u:${session.user_id}`
    : `d:${session.script_id ?? '0'}:${__hwid}`

  const __executor = typeof body.executor === 'string' && body.executor.length > 0
    ? body.executor.slice(0, __max_executor)
    : 'Unknown'

  const __load_s = typeof body.load_s === 'number' && Number.isFinite(body.load_s)
    ? Math.min(Math.max(body.load_s, 0), __max_load_s)
    : 0

  const __loader_s = typeof body.loader_s === 'number' && Number.isFinite(body.loader_s)
    ? Math.min(Math.max(body.loader_s, 0), __max_load_s)
    : __load_s

  const __script_name = typeof body.script === 'string' && body.script.length > 0
    ? body.script.slice(0, __max_script)
    : null

  const __fps = (value: unknown): number | null =>
    typeof value === 'number' && Number.isFinite(value) ? Math.min(Math.max(value, 0), 240) : null
  const __fps_min      = __fps(body.fps_min)
  const __fps_avg      = __fps(body.fps_avg)
  const __fps_post_min = __fps(body.fps_post_min)
  const __fps_post_avg = __fps(body.fps_post_avg)
  const __phases       = clean_phases(body.phases)

  const __resolved_name = __script_name
    ?? (session.script_id
      ? await projects_dal.script_by_id(session.script_id)
          .then(__script => (__script?.name ? __script.name.slice(0, __max_script) : null))
          .catch(() => null)
      : null)

  const __day = loader_debug.wib_day()
  if (await dbg_cache.claim_sample_slot(__subject, __day).catch(() => false)) {
    dbg_cache.record_sample(__day, {
      ts         : Date.now(),
      session_id,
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
    session_id,
    project_id  : session.project_id ?? null,
    script_id   : session.script_id  ?? null,
    user_id     : session.user_id    ?? null,
    executor    : __executor,
    load_s      : __load_s,
    fps_min     : __fps_min,
    fps_avg     : __fps_avg,
    script_name : __resolved_name,
    loader_s    : __loader_s,
    fps_post_min: __fps_post_min,
    fps_post_avg: __fps_post_avg,
    phases      : __phases,
  }).catch(() => {})

}

/**
 * @description ingest one legacy standalone daily-debug beacon for an existing session.
 * @param {NextRequest} req request carrying the legacy JSON snapshot
 * @returns {Promise<NextResponse>} plain-text result ignored by the loader
 */
export async function handle_v9_dbg(req: NextRequest): Promise<NextResponse> {

  const __txt = (value: string, status: number) => new NextResponse(value, {
    status,
    headers: { 'content-type': 'text/plain; charset=utf-8' },
  })

  const body = (await req.json().catch(() => null)) as v9_debug_snapshot | null
  if (!body || typeof body.session_id !== 'string' || body.session_id.length === 0) {
    return __txt('! bad_request', 400)
  }

  const session = await sessions_dal.session_get(body.session_id).catch(() => null)
  if (!session) return __txt('! no_session', 401)

  await record_v9_debug_snapshot(body.session_id, session, body)
  return __txt('ok', 200)

}
