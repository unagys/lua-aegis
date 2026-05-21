import { NextRequest, NextResponse } from 'next/server'
import { z }                        from 'zod'
import * as jose                    from 'jose'
import * as rate_limit              from '@core/security/rateLimit'
import * as middleware              from '@core/security/requestGuard'
import * as models                  from '@/models'
import * as projects                from '@core/database/dal/projects'
import * as sessions_dal            from '@core/database/dal/sessions'
import * as outbound                from '@core/database/dal/outbound_messages'
import * as ws_registry             from '@core/realtime/ws_registry'
import { __rl_api_public }          from '@/lib/constants'
import * as env                     from '@/lib/env'

// - script restart endpoint — bulk-kicks every active session for a script.                          - \\
// - body { at? }:                                                                                     - \\
// -   omitted (or at <= now)  → immediate kick. enqueues `{k:'script_restarted'}` per session, pushes - \\
// -                              via WebSocket where alive (notify_shutdown atomically drains + closes), - \\
// -                              HTTP-only loaders pick up the toast on the next heartbeat 401 drain.    - \\
// -   at > now                → scheduled. writes metadata.kick_at/kick_key on each active session;     - \\
// -                              the heartbeat enforces the kick at the scheduled time.                  - \\
// - the user-facing title + desc live in the loader's lua_aegis.kick_message[<kick_key>] entry.         - \\
// - keep `__kick_key` here in sync with core/loader/loader.template.lua → kick_message.script_restarted. - \\

const __body_schema = z.object({
  at: z.number().int().positive().optional(),
})

const __kick_key = 'script_restarted'

/**
 * @description session cookie verify → returns owner_id (sub) or null
 * @param {NextRequest} req
 * @returns {Promise<string | null>}
 */
async function __verify_session(req: NextRequest): Promise<string | null> {

  const token = req.cookies.get('__atmc__sess__')?.value
  if (!token) return null

  try {
    const secret      = new TextEncoder().encode(env.req_secret('JWT_SECRET', 'dev-secret-change-me'))
    const { payload } = await jose.jwtVerify(token, secret, { algorithms: ['HS256'] })
    return payload.sub as string
  } catch {
    return null
  }

}

/**
 * @description POST /api/v3/projects/:project_uuid/scripts/:script_uuid/restart
 *   bulk-kicks every active session for the script with a "Script Restarted" toast.
 *   body `{ at?: number }`:
 *     - immediate (at omitted or at <= now) → enqueue `{k:'script_restarted'}` per session, push via
 *       WebSocket where alive (notify_shutdown atomically drains + closes socket; loader's OnClose
 *       treats code 4001 as "shutdown by owner"), then bulk-force-expire so HTTP-only loaders pick
 *       the toast up on the next heartbeat 401 drain.
 *     - scheduled (at > now) → write metadata.kick_at + kick_key on each active session; the v8
 *       heartbeat enforces the kick at the scheduled time (enqueue + notify_shutdown + force_expire).
 *   the user-facing title + desc live in the loader's `lua_aegis.kick_message.script_restarted` entry.
 * @param {NextRequest} req
 * @param {{ project_uuid: string; script_uuid: string }} params
 * @returns {NextResponse} 200 { kicked, scheduled_at, delivered_ws?, transport? } | 400 | 401 | 404 | 422 | 429
 */
export async function handle_script_restart(

  req   : NextRequest,
  params: { project_uuid: string; script_uuid: string },

): Promise<NextResponse> {

  const ip   = middleware.get_client_ip(req)
  const rl   = rate_limit.check_rate_limit(`script_restart:${ip}`, __rl_api_public.window_ms, __rl_api_public.max)
  const hdrs = rate_limit.rate_limit_headers(__rl_api_public.max, rl.remaining, rl.reset_ms)

  if (!rl.allowed) {
    return NextResponse.json(models.err_response('Rate limit exceeded', 'RATE_LIMIT'), { status: 429, headers: hdrs })
  }

  const owner_id = await __verify_session(req)
  if (!owner_id) {
    return NextResponse.json(models.err_response('Unauthorized', 'UNAUTHORIZED'), { status: 401, headers: hdrs })
  }

  const { project_uuid, script_uuid } = params

  // - parse + validate body (empty body is allowed = immediate restart) - \\
  let __body: { at?: number } = {}
  try {
    const __raw = await req.text()
    if (__raw) {
      const __json   = JSON.parse(__raw)
      const __parsed = __body_schema.safeParse(__json)
      if (!__parsed.success) {
        return NextResponse.json(models.err_response('Invalid body', 'VALIDATION'), { status: 422, headers: hdrs })
      }
      __body = __parsed.data
    }
  } catch {
    return NextResponse.json(models.err_response('Invalid JSON body', 'BAD_REQUEST'), { status: 400, headers: hdrs })
  }

  // - verify ownership + script belongs to project - \\
  const project = await projects.project_by_id(project_uuid, owner_id).catch(() => null)
  if (!project) {
    return NextResponse.json(models.err_response('Project not found', 'NOT_FOUND'), { status: 404, headers: hdrs })
  }

  const __belongs = project.scripts?.some((s: { id: string }) => s.id === script_uuid)
  if (!__belongs) {
    return NextResponse.json(models.err_response('Script not found', 'NOT_FOUND'), { status: 404, headers: hdrs })
  }

  const __now_s    = Math.floor(Date.now() / 1000)
  // - key-only envelope: loader looks up lua_aegis.kick_message[__kick_key] for title + desc. - \\
  const __payload  = JSON.stringify({ k: __kick_key })
  const __is_sched = !!(__body.at && __body.at > __now_s)

  // - snapshot active sessions up-front so both branches operate on the same target set - \\
  const __active = await sessions_dal.sessions_active_by_script(script_uuid, project_uuid).catch(() => [])

  // !!! SCHEDULED PATH !!! \\
  // - durability first: write the schedule onto the scripts row so it survives even with zero       - \\
  // - active sessions and the dashboard always knows what's pending.                                  - \\
  // - then propagate to each currently-active session's metadata so the heartbeat (v8) can enforce   - \\
  // - the kick at the scheduled time on those existing connections (sessions started later won't be  - \\
  // - auto-kicked — that's the documented limitation in the schedule modal copy).                     - \\
  if (__is_sched) {

    const __kick_at = __body.at as number

    try {
      await projects.script_set_scheduled_restart(script_uuid, project_uuid, __kick_at, __kick_key)
    } catch (e) {
      console.log('[ - SCRIPT_RESTART - ] persist schedule on script row failed:', (e as Error).message)
      return NextResponse.json(models.err_response('Failed to schedule restart', 'SERVER_ERROR'), { status: 500, headers: hdrs })
    }

    let __scheduled = 0
    for (const __sess of __active) {
      try {
        await sessions_dal.session_set_metadata(__sess.session_id, project_uuid, {
          kick_at : __kick_at,
          kick_key: __kick_key,
        })
        __scheduled++
      } catch (e) {
        console.log(`[ - SCRIPT_RESTART - ] schedule metadata failed for ${__sess.session_id}:`, (e as Error).message)
      }
    }

    return NextResponse.json(
      models.ok_response({ kicked: __scheduled, scheduled_at: __kick_at }),
      { status: 200, headers: hdrs },
    )

  }

  // !!! IMMEDIATE PATH !!! \\
  // - per-session: enqueue final toast → notify_shutdown (atomic drain + WS push + close socket).    - \\
  // - notify_shutdown is a no-op when no live socket exists; HTTP-only loaders pick the toast up on   - \\
  // - their next heartbeat 401 drain (v8 heartbeat returns __messages even on session-expired).        - \\
  let __delivered_ws = 0
  for (const __sess of __active) {
    try {
      await outbound.outbound_enqueue({
        session_id: __sess.session_id,
        project_id: project_uuid,
        user_id   : __sess.user_id,
        payload   : __payload,
      })
    } catch (e) {
      console.log(`[ - SCRIPT_RESTART - ] enqueue failed for ${__sess.session_id}:`, (e as Error).message)
    }
    if (ws_registry.has_socket(__sess.session_id)) __delivered_ws++
    void ws_registry.notify_shutdown(__sess.session_id, __payload).catch(() => {})
  }

  // - bulk-expire AFTER the toast has been queued + WS-pushed so the heartbeat 401 path can still     - \\
  // - drain leftover messages for HTTP-only sessions. only updates rows still alive at this moment.    - \\
  let __kicked = 0
  try {
    __kicked = await sessions_dal.sessions_force_expire_by_script(script_uuid, project_uuid, __now_s - 1)
  } catch (e) {
    console.log('[ - SCRIPT_RESTART - ] bulk expire failed:', (e as Error).message)
    return NextResponse.json(models.err_response('Failed to restart script', 'SERVER_ERROR'), { status: 500, headers: hdrs })
  }

  // - immediate kick supersedes any pending schedule on the script row. non-fatal — if this fails - \\
  // - the next dashboard read still filters elapsed schedules out, so worst case is a stale row.   - \\
  await projects.script_clear_scheduled_restart(script_uuid, project_uuid).catch(e =>
    console.log('[ - SCRIPT_RESTART - ] clear pending schedule failed:', (e as Error).message),
  )

  return NextResponse.json(
    models.ok_response({
      kicked       : __kicked,
      scheduled_at : __now_s - 1,
      delivered_ws : __delivered_ws,
      transport    : __delivered_ws > 0 ? 'mixed' : 'heartbeat',
    }),
    { status: 200, headers: hdrs },
  )

}
