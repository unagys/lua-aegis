import { NextRequest, NextResponse }    from 'next/server'
import { z }                            from 'zod'
import * as rate_limit                  from '@core/security/rateLimit'
import * as middleware                  from '@core/security/requestGuard'
import * as models                      from '@/models'
import * as audit                       from '@core/logger/audit'
import * as projects                    from '@core/database/dal/projects'
import * as users_dal                   from '@core/database/dal/users'
import * as account_registry            from '@core/database/dal/account_registry'
import { is_at_least }                  from '@/lib/plan_limits'
import { banned_hwid_remove }           from '@core/database/dal/banned_hwids'
import * as sessions_dal                from '@core/database/dal/sessions'
import * as outbound                    from '@core/database/dal/outbound_messages'
import * as roblox_places                from '@core/database/dal/roblox_places'
import * as ws_registry                  from '@core/realtime/ws_registry'
import * as active_session_policy        from '@core/security/active_session_policy'
import * as active_session_terminal      from '@core/security/active_session_terminal'
import { proj_users_cache_invalidate }  from '@core/cache/projects_users_cache'
import { account_details_cache_invalidate } from '@core/cache/account_details_cache'
import { __rl_api_public }              from '@/lib/constants'
import { require_project_permission }   from '@core/security/workspace_access'
import { workspace_error_response }     from '@/controller/v3/workspaces/v3.workspace_helpers'

// - per-user action endpoints (delete, edit, reset-hwid) — scoped by (project_uuid, user_id). - \\
// - all routes auth via session cookie and verify project ownership before mutation.            - \\

// !!! SHARED HELPERS !!! \\

interface __ctx_ok {
  ok      : true
  owner_id: string
  user    : users_dal.user_row
  hdrs    : Record<string, string>
}

interface __ctx_err {
  ok      : false
  response: NextResponse
}

/**
 * @description rate-limit + session + project ownership + user-belongs-to-project gate.
 * @param {NextRequest} req
 * @param {string} project_uuid
 * @param {string} user_id
 * @param {string} bucket
 * @returns {Promise<__ctx_ok | __ctx_err>}
 */
async function __gate(

  req         : NextRequest,
  project_uuid: string,
  user_id     : string,
  bucket      : string,

): Promise<__ctx_ok | __ctx_err> {

  const ip   = middleware.get_client_ip(req)
  const rl   = rate_limit.check_rate_limit(`${bucket}:${ip}`, __rl_api_public.window_ms, __rl_api_public.max)
  const hdrs = rate_limit.rate_limit_headers(__rl_api_public.max, rl.remaining, rl.reset_ms)

  if (!rl.allowed) {
    return { ok: false, response: NextResponse.json(models.err_response('Rate limit exceeded', 'RATE_LIMIT'), { status: 429, headers: hdrs }) }
  }

  let access
  try {
    access = await require_project_permission(req, project_uuid, 'users_manage')
  } catch (error) {
    return { ok: false, response: workspace_error_response(error, hdrs) }
  }
  const project  = access.project
  const owner_id = access.context.owner_id

  const user = await users_dal.user_by_id(user_id).catch(() => null)
  if (!user || user.project_id !== project.id) {
    return { ok: false, response: NextResponse.json(models.err_response('User not found', 'NOT_FOUND'), { status: 404, headers: hdrs }) }
  }

  return { ok: true, owner_id, user, hdrs }

}

// !!! 1. HARD DELETE USER !!! \\

/**
 * @description DELETE /api/v3/projects/:project_uuid/users/:user_id
 *   permanently removes a users row. cannot be undone.
 * @param {NextRequest} req
 * @param {{ project_uuid: string; user_id: string }} params
 * @returns {Promise<NextResponse>} 200 { deleted } | 4xx
 */
export async function handle_user_delete(

  req   : NextRequest,
  params: { project_uuid: string; user_id: string },

): Promise<NextResponse> {

  const ctx = await __gate(req, params.project_uuid, params.user_id, 'user_delete')
  if (!ctx.ok) return ctx.response
  const { owner_id, user, hdrs } = ctx

  let __targets: Awaited<ReturnType<typeof sessions_dal.sessions_policy_targets_by_user>> | null = null
  try {
    if (active_session_policy.get_active_session_policy_mode() === 'on') {
      __targets = await sessions_dal.sessions_policy_targets_by_user(user.id, user.project_id)
    }
    const __deleted = await users_dal.user_delete_with_session_expiry(user.id, user.project_id)
    if (!__deleted.deleted) {
      return NextResponse.json(models.err_response('User not found', 'NOT_FOUND'), { status: 404, headers: hdrs })
    }
  } catch (e) {
    console.log('[ - USER_DELETE - ] failed:', (e as Error).message)
    return NextResponse.json(models.err_response('Failed to delete user', 'INTERNAL'), { status: 500, headers: hdrs })
  }

  if (__targets) {
    await active_session_terminal.dispatch_active_session_terminal({
      project_id: user.project_id,
      policy    : active_session_policy.administrative_active_session_policy('user_missing'),
      targets   : __targets,
    }).catch(error => {
      console.log('[ - USER_DELETE - ] terminal delivery failed:', (error as Error).message)
      audit.audit_log({
        event   : 'anomaly.detected',
        metadata: {
          result    : 'user_delete_terminal_delivery_failed',
          user_id   : user.id,
          project_id: user.project_id,
        },
      })
    })
  }
  await Promise.all([
    proj_users_cache_invalidate(owner_id, params.project_uuid),
    account_details_cache_invalidate(owner_id),
  ])

  audit.audit_log({
    event   : 'user.delete',
    metadata: { project_id: user.project_id, user_id: user.id, discord_id: user.discord_id ?? null, owner_id },
  })

  return NextResponse.json(
    models.ok_response({ deleted: true, user_id: user.id }),
    { status: 200, headers: hdrs },
  )

}

// !!! 2. UPDATE USER (note + ban/unban + key_expire) !!! \\

const __update_schema = z.object({
  note      : z.string().max(512).nullable().optional(),
  banned    : z.boolean().optional(),
  ban_reason: z.string().max(256).nullable().optional(),
  // - unix seconds (absolute), or null for permanent. omit to leave unchanged. - \\
  key_expire: z.number().int().nullable().optional(),
})

/**
 * @description PATCH /api/v3/projects/:project_uuid/users/:user_id
 *   updates the admin-editable note and/or ban status.
 *   - banned=true → sets status='banned' with optional ban_reason
 *   - banned=false → restores status to 'active' (or 'no_hwid' if no fingerprint)
 *   - note → sets note (null to clear)
 * @param {NextRequest} req
 * @param {{ project_uuid: string; user_id: string }} params
 * @returns {Promise<NextResponse>} 200 { updated } | 4xx
 */
export async function handle_user_update(

  req   : NextRequest,
  params: { project_uuid: string; user_id: string },

): Promise<NextResponse> {

  const ctx = await __gate(req, params.project_uuid, params.user_id, 'user_update')
  if (!ctx.ok) return ctx.response
  const { owner_id, user, hdrs } = ctx

  const guard = middleware.guard_request(req, { require_json: true })
  if (!guard.ok) {
    return NextResponse.json(models.err_response(guard.error, 'BAD_REQUEST'), { status: 400, headers: hdrs })
  }

  let body: unknown
  try { body = await req.json() }
  catch { return NextResponse.json(models.err_response('Invalid JSON', 'BAD_REQUEST'), { status: 400, headers: hdrs }) }

  const parsed = __update_schema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json(models.err_response(parsed.error.issues[0].message, 'VALIDATION'), { status: 422, headers: hdrs })
  }

  const { note, banned, ban_reason, key_expire } = parsed.data

  try {

    if (note !== undefined) {
      await users_dal.user_update_note(user.id, note ?? null)
    }

    if (key_expire !== undefined) {
      await users_dal.user_update_expire(user.id, key_expire)
    }

    if (banned === true) {
      await users_dal.user_ban({
        user_id   : user.id,
        ban_reason: ban_reason ?? null,
      })
    } else if (banned === false) {
      await users_dal.user_unban(user.id)
      // - clear orphaned HWID blacklist row so the user can /v9/init from the same machine again. - \\
      // - v9_tamper_kick writes both users.status='banned' AND a project_banned_hwids entry; the    - \\
      // - users-only unban above leaves the HWID gate firing forever otherwise.                     - \\
      // - non-fatal: unban already succeeded; surface the failure in logs only.                      - \\
      if (user.fingerprint) {
        await banned_hwid_remove(user.project_id, user.fingerprint).catch(e =>
          console.log('[ - USER_UPDATE - ] banned_hwid_remove failed:', (e as Error).message),
        )
      }
    }

  } catch (e) {
    console.log('[ - USER_UPDATE - ] failed:', (e as Error).message)
    return NextResponse.json(models.err_response('Failed to update user', 'INTERNAL'), { status: 500, headers: hdrs })
  }
  const __administrative_reason = banned === true
    ? 'user_banned' as const
    : key_expire != null && key_expire < Math.floor(Date.now() / 1000)
      ? 'user_expired' as const
      : null
  if (__administrative_reason) {
    try {
      if (active_session_policy.get_active_session_policy_mode() === 'on') {
        const [targets] = await Promise.all([
          sessions_dal.sessions_policy_targets_by_user(user.id, user.project_id),
          sessions_dal.sessions_force_expire_by_users([user.id], user.project_id, 'v8'),
        ])
        await active_session_terminal.dispatch_active_session_terminal({
          project_id: user.project_id,
          policy    : active_session_policy.administrative_active_session_policy(__administrative_reason),
          targets,
        })
      } else {
        await sessions_dal.sessions_force_expire_by_users([user.id], user.project_id)
      }
    } catch (error) {
      console.log('[ - USER_UPDATE - ] active-session sweep failed:', (error as Error).message)
      audit.audit_log({
        event   : 'anomaly.detected',
        metadata: {
          result    : 'user_update_active_session_sweep_failed',
          reason    : __administrative_reason,
          user_id   : user.id,
          project_id: user.project_id,
        },
      })
    }
  }
  await Promise.all([
    proj_users_cache_invalidate(owner_id, params.project_uuid),
    account_details_cache_invalidate(owner_id),
  ])

  audit.audit_log({
    event   : 'user.update',
    metadata: {
      project_id : user.project_id,
      user_id    : user.id,
      note_set   : note       !== undefined,
      expire_set : key_expire !== undefined,
      ban_change : banned     !== undefined ? banned : null,
      owner_id,
    },
  })

  return NextResponse.json(
    models.ok_response({ updated: true, user_id: user.id }),
    { status: 200, headers: hdrs },
  )

}

// !!! 3. RESET HWID BY USER ID !!! \\

/**
 * @description POST /api/v3/projects/:project_uuid/users/:user_id/reset-hwid
 *   clears fingerprint on the users row, status → 'reset'. next execution rebinds.
 * @param {NextRequest} req
 * @param {{ project_uuid: string; user_id: string }} params
 * @returns {Promise<NextResponse>} 200 { reset } | 4xx
 */
export async function handle_user_reset_hwid(

  req   : NextRequest,
  params: { project_uuid: string; user_id: string },

): Promise<NextResponse> {

  const ctx = await __gate(req, params.project_uuid, params.user_id, 'user_reset_hwid')
  if (!ctx.ok) return ctx.response
  const { owner_id, user, hdrs } = ctx

  if (user.status === 'no_hwid') {
    return NextResponse.json(
      models.ok_response({ reset: false, no_hwid_yet: true, user_id: user.id }),
      { status: 200, headers: hdrs },
    )
  }

  // - per-project gates: feature flag + cooldown. mirrors v3.user_lookup.handle_user_reset_hwid_v3 - \\
  // - so the dashboard and bot reset paths behave identically.                                       - \\
  const __settings = await projects.project_settings_by_id(user.project_id).catch(() => null)

  if (__settings && __settings.allow_hwid_reset === false) {
    return NextResponse.json(
      models.err_response('HWID reset is disabled for this project', 'FORBIDDEN'),
      { status: 403, headers: hdrs },
    )
  }

  const __cd_hours = __settings?.hwid_reset_cd_h ?? 0
  if (__cd_hours > 0 && user.last_reset && user.last_reset > 0) {
    const __now         = Math.floor(Date.now() / 1000)
    const __ready_at    = user.last_reset + (__cd_hours * 3600)
    const __remaining_s = __ready_at - __now
    if (__remaining_s > 0) {
      const __remaining_h = Math.ceil(__remaining_s / 3600)
      return NextResponse.json(
        models.err_response(
          `HWID reset is on cooldown. Try again in about ${__remaining_h}h.`,
          'COOLDOWN',
        ),
        { status: 429, headers: hdrs },
      )
    }
  }

  // - mirror v3.user_lookup.handle_user_reset_hwid_v3: capture the just-cleared HWID before the      - \\
  // - fingerprint nil-out so /v9/init can fire the deferred alert at the next rebind.                  - \\
  const __old_hwid = user.fingerprint ?? null

  try {
    await users_dal.user_set_fingerprint(user.id, null)
  } catch (e) {
    console.log('[ - USER_RESET_HWID - ] failed:', (e as Error).message)
    return NextResponse.json(models.err_response('Failed to reset HWID', 'INTERNAL'), { status: 500, headers: hdrs })
  }

  if (__old_hwid) {
    void users_dal.user_set_pending_reset_log(user.id, __old_hwid)
  }
  await Promise.all([
    proj_users_cache_invalidate(owner_id, params.project_uuid),
    account_details_cache_invalidate(owner_id),
  ])

  audit.audit_log({
    event   : 'hwid.reset',
    metadata: { mode: 'user_reset_hwid', project_id: user.project_id, user_id: user.id, owner_id },
  })

  return NextResponse.json(
    models.ok_response({ reset: true, no_hwid_yet: false, user_id: user.id }),
    { status: 200, headers: hdrs },
  )

}

// !!! 4. LIST ACTIVE SESSIONS !!! \\

/**
 * @description GET /api/v3/projects/:project_uuid/users/:user_id/sessions
 *   list active (started, not expired) sessions for this user.
 *   used by dashboard "Active Sessions" tab.
 * @param {NextRequest} req
 * @param {{ project_uuid: string; user_id: string }} params
 * @returns {Promise<NextResponse>} 200 { sessions } | 4xx
 */
export async function handle_user_sessions(

  req   : NextRequest,
  params: { project_uuid: string; user_id: string },

): Promise<NextResponse> {

  const ctx = await __gate(req, params.project_uuid, params.user_id, 'user_sessions')
  if (!ctx.ok) return ctx.response
  const { user, hdrs } = ctx

  const rows = await sessions_dal.sessions_active_by_user(user.id).catch(() => [])

  // - resolve Roblox place names + Script names server-side once (each batched, cached) - \\
  const __place_ids = Array.from(new Set(
    rows.map(r => r.place_id).filter((p): p is string => typeof p === 'string' && p.length > 0),
  ))
  const __script_ids = Array.from(new Set(
    rows.map(r => r.script_id).filter((s): s is string => typeof s === 'string' && s.length > 0),
  ))

  const [__place_map, __script_rows] = await Promise.all([
    __place_ids.length
      ? roblox_places.resolve_place_names(__place_ids).catch(() => new Map<string, string>())
      : Promise.resolve(new Map<string, string>()),
    __script_ids.length
      ? Promise.all(__script_ids.map(id => projects.script_by_id(id).catch(() => null)))
      : Promise.resolve([] as (Awaited<ReturnType<typeof projects.script_by_id>>)[]),
  ])

  // - id → script name (fall back to the id itself when the row is missing/inaccessible) - \\
  const __script_map = new Map<string, string>()
  for (const __row of __script_rows) {
    if (__row && typeof __row.id === 'string' && typeof __row.name === 'string') {
      __script_map.set(__row.id, __row.name)
    }
  }

  const __out = rows.map(s => {
    const __metadata = (s.metadata ?? {}) as Record<string, unknown>
    return {
      session_id : s.session_id,
      // - the licensed key string (NOT the license_keys.id FK — sessions.key_id is intentionally null per migration design). - \\
      // - sourced from session_create where it's stashed under metadata.key alongside metadata.key_label.                  - \\
      script_key : typeof __metadata.key === 'string' ? __metadata.key : null,
      key_label  : typeof __metadata.key_label === 'string' ? __metadata.key_label : null,
      place_id   : s.place_id ?? null,
      place_name : s.place_id ? (__place_map.get(s.place_id) ?? null) : null,
      // - which project script this session is running. id from sessions.script_id, name from scripts table. - \\
      script_id  : s.script_id ?? null,
      script_name: s.script_id ? (__script_map.get(s.script_id) ?? null) : null,
      executions : s.executions,
      expires_at : s.expires_at,
      created_at : s.created_at,
      executor   : typeof __metadata.executor === 'string' ? __metadata.executor : null,
      roblox_uid : typeof __metadata.uid      === 'string' ? __metadata.uid      : null,
      device     : typeof __metadata.device   === 'string' ? __metadata.device   : null,
      region     : typeof __metadata.region   === 'string' ? __metadata.region   : null,
      // - scheduled shutdown that the heartbeat enforces (set by /actions, null otherwise) - \\
      kick_at    : typeof __metadata.kick_at  === 'number' ? __metadata.kick_at  : null,
    }
  })

  return NextResponse.json(
    models.ok_response({ user_id: user.id, sessions: __out }),
    { status: 200, headers: hdrs },
  )

}

// !!! 5. SHUTDOWN A USER'S SESSION !!! \\

/**
 * @description POST /api/v3/projects/:project_uuid/users/:user_id/sessions/:session_id/shutdown
 *   force-expire a single session belonging to this user. next heartbeat returns 401 → loader exits.
 * @param {NextRequest} req
 * @param {{ project_uuid: string; user_id: string; session_id: string }} params
 * @returns {Promise<NextResponse>} 200 { shutdown } | 404 | 4xx
 */
export async function handle_user_session_shutdown(

  req   : NextRequest,
  params: { project_uuid: string; user_id: string; session_id: string },

): Promise<NextResponse> {

  const ctx = await __gate(req, params.project_uuid, params.user_id, 'user_session_shutdown')
  if (!ctx.ok) return ctx.response
  const { owner_id, user, hdrs } = ctx

  // - verify session belongs to this user (within project) - \\
  const sess = await sessions_dal.session_get_in_project(params.session_id, user.project_id).catch(() => null)
  if (!sess || sess.user_id !== user.id) {
    return NextResponse.json(models.err_response('Session not found', 'NOT_FOUND'), { status: 404, headers: hdrs })
  }

  let __ok: boolean
  try {
    __ok = await sessions_dal.session_force_expire(params.session_id, user.project_id)
  } catch (e) {
    console.log('[ - USER_SESSION_SHUTDOWN - ] failed:', (e as Error).message)
    return NextResponse.json(models.err_response('Failed to shutdown session', 'INTERNAL'), { status: 500, headers: hdrs })
  }

  if (!__ok) {
    return NextResponse.json(models.err_response('Session already inactive', 'NOT_FOUND'), { status: 404, headers: hdrs })
  }

  audit.audit_log({
    event   : 'auth.logout',
    metadata: { mode: 'dashboard_session_shutdown', project_id: user.project_id, user_id: user.id, session_id: params.session_id, owner_id },
  })

  return NextResponse.json(
    models.ok_response({ shutdown: true, session_id: params.session_id }),
    { status: 200, headers: hdrs },
  )

}

// !!! 6. SEND A TOAST MESSAGE TO A SESSION !!! \\

const __session_msg_schema = z.object({
  payload: z.string().min(1).max(256),
})

/**
 * @description POST /api/v3/projects/:project_uuid/users/:user_id/sessions/:session_id/message
 *   enqueue a toast message — delivered on the next heartbeat (within ~20s).
 * @param {NextRequest} req
 * @param {{ project_uuid: string; user_id: string; session_id: string }} params
 * @returns {Promise<NextResponse>} 200 { queued } | 4xx
 */
export async function handle_user_session_message(

  req   : NextRequest,
  params: { project_uuid: string; user_id: string; session_id: string },

): Promise<NextResponse> {

  const ctx = await __gate(req, params.project_uuid, params.user_id, 'user_session_message')
  if (!ctx.ok) return ctx.response
  const { user, hdrs } = ctx

  const guard = middleware.guard_request(req, { require_json: true })
  if (!guard.ok) {
    return NextResponse.json(models.err_response(guard.error, 'BAD_REQUEST'), { status: 400, headers: hdrs })
  }

  let body: unknown
  try { body = await req.json() }
  catch { return NextResponse.json(models.err_response('Invalid JSON', 'BAD_REQUEST'), { status: 400, headers: hdrs }) }

  const parsed = __session_msg_schema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json(models.err_response(parsed.error.issues[0].message, 'VALIDATION'), { status: 422, headers: hdrs })
  }

  const sess = await sessions_dal.session_get_in_project(params.session_id, user.project_id).catch(() => null)
  if (!sess || sess.user_id !== user.id) {
    return NextResponse.json(models.err_response('Session not found', 'NOT_FOUND'), { status: 404, headers: hdrs })
  }

  try {
    await outbound.outbound_enqueue({
      session_id: params.session_id,
      project_id: user.project_id,
      user_id   : user.id,
      payload   : parsed.data.payload,
    })
  } catch (e) {
    console.log('[ - USER_SESSION_MESSAGE - ] enqueue failed:', (e as Error).message)
    return NextResponse.json(models.err_response('Failed to queue message', 'INTERNAL'), { status: 500, headers: hdrs })
  }

  return NextResponse.json(
    models.ok_response({ queued: true, session_id: params.session_id }),
    { status: 200, headers: hdrs },
  )

}

// !!! 7. UNIFIED SESSION ACTIONS (shutdown / message + optional schedule) !!! \\

const __shutdown_default_title = 'Session Expired'
const __shutdown_default_desc  = 'You have been shutdowned by the owner -- as a request'

// - delivery-poll knobs. WS-connected sessions ack quickly (pump_session marks delivered_at - \\
// - synchronously), so 5s is plenty. HTTP-fallback sessions wait for the next heartbeat tick   - \\
// - (~20s loader interval) — give them a 25s window so one tick fits comfortably.              - \\
const __deliver_poll_ws_ms   = 5_000
const __deliver_poll_http_ms = 25_000
const __deliver_poll_step_ms = 250

/**
 * @description poll script_outbound_messages.delivered_at for the given row until set or timeout.
 * @param {string} row_id
 * @param {number} timeout_ms
 * @returns {Promise<boolean>} true when delivered_at is non-null before deadline
 */
async function __wait_for_delivery(row_id: string, timeout_ms: number): Promise<boolean> {

  const __deadline = Date.now() + timeout_ms
  while (Date.now() < __deadline) {
    if (await outbound.outbound_is_delivered(row_id)) return true
    await new Promise(r => setTimeout(r, __deliver_poll_step_ms))
  }
  return false

}

const __actions_schema = z.discriminatedUnion('actions', [
  z.object({
    actions      : z.literal('shutdown'),
    title        : z.string().min(1).max(64).optional(),
    desc         : z.string().min(1).max(256).optional(),
    kick_schedule: z.number().int().positive().optional(),
  }),
  z.object({
    actions : z.literal('message'),
    title   : z.string().min(1).max(64),
    desc    : z.string().min(1).max(256),
    schedule: z.number().int().positive().optional(),
  }),
])

/**
 * @description POST /api/v3/projects/:project_uuid/users/:user_id/sessions/:session_id/actions
 *   unified action endpoint. body discriminated by `actions`:
 *     { actions: 'shutdown', title?, desc?, kick_schedule? }
 *     { actions: 'message',  title,  desc,  schedule? }
 *   shutdown: enqueues a final toast (`<title>: <desc>`) and force-expires the session immediately;
 *     when kick_schedule is in the future the kick metadata is written to sessions.metadata
 *     (kick_at / kick_title / kick_desc) and the heartbeat enforces it on the next beat.
 *   message:  enqueues `<title>: <desc>` for delivery on the next heartbeat. when `schedule` is in
 *     the future, delivery is deferred (currently a no-op — the field is accepted and logged for a
 *     follow-up migration that adds a deliver_at column to script_outbound_messages).
 *   note: WebSocket transport is not viable for Roblox executors (HTTP-only); we intentionally
 *     reuse the heartbeat polling transport for both action types.
 * @param {NextRequest} req
 * @param {{ project_uuid: string; user_id: string; session_id: string }} params
 * @returns {Promise<NextResponse>} 200 { result } | 4xx
 */
export async function handle_user_session_actions(

  req   : NextRequest,
  params: { project_uuid: string; user_id: string; session_id: string },

): Promise<NextResponse> {

  const ctx = await __gate(req, params.project_uuid, params.user_id, 'user_session_actions')
  if (!ctx.ok) return ctx.response
  const { owner_id, user, hdrs } = ctx

  const guard = middleware.guard_request(req, { require_json: true })
  if (!guard.ok) {
    return NextResponse.json(models.err_response(guard.error, 'BAD_REQUEST'), { status: 400, headers: hdrs })
  }

  let body: unknown
  try { body = await req.json() }
  catch { return NextResponse.json(models.err_response('Invalid JSON', 'BAD_REQUEST'), { status: 400, headers: hdrs }) }

  const parsed = __actions_schema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json(models.err_response(parsed.error.issues[0].message, 'VALIDATION'), { status: 422, headers: hdrs })
  }

  // - verify session belongs to this user (within project) - \\
  const sess = await sessions_dal.session_get_in_project(params.session_id, user.project_id).catch(() => null)
  if (!sess || sess.user_id !== user.id) {
    return NextResponse.json(models.err_response('Session not found', 'NOT_FOUND'), { status: 404, headers: hdrs })
  }

  const __now_s = Math.floor(Date.now() / 1000)

  // !!! SHUTDOWN !!! \\
  if (parsed.data.actions === 'shutdown') {

    // - "Custom shutdown messages" is a Pro+ pricing feature. Free/Starter still shutdown sessions, - \\
    // - but custom title/desc are stripped to the defaults. matches the pricing tier "Pro: Custom    - \\
    // - shutdown messages" line — they're the ones paying for the override capability.                - \\
    if (parsed.data.title !== undefined || parsed.data.desc !== undefined) {
      const __acct_plan = (await account_registry.registry_by_uuid(owner_id))?.plan ?? 'free'
      if (!is_at_least(__acct_plan, 'pro')) {
        return NextResponse.json(
          models.err_response('Custom shutdown messages require a Pro plan or higher', 'UPGRADE_REQUIRED'),
          { status: 402, headers: hdrs },
        )
      }
    }

    const __title = parsed.data.title ?? __shutdown_default_title
    const __desc  = parsed.data.desc  ?? __shutdown_default_desc

    // - schedule path: persist on session metadata, heartbeat enforces - \\
    if (parsed.data.kick_schedule && parsed.data.kick_schedule > __now_s) {

      try {
        await sessions_dal.session_set_metadata(params.session_id, user.project_id, {
          kick_at   : parsed.data.kick_schedule,
          kick_title: __title,
          kick_desc : __desc,
        })
      } catch (e) {
        console.log('[ - SESSION_ACTIONS - ] schedule write failed:', (e as Error).message)
        return NextResponse.json(models.err_response('Failed to schedule shutdown', 'INTERNAL'), { status: 500, headers: hdrs })
      }

      audit.audit_log({
        event   : 'auth.logout',
        metadata: {
          mode      : 'dashboard_session_shutdown_scheduled',
          project_id: user.project_id,
          user_id   : user.id,
          session_id: params.session_id,
          kick_at   : parsed.data.kick_schedule,
          owner_id,
        },
      })

      return NextResponse.json(
        models.ok_response({
          scheduled : true,
          shutdown  : false,
          session_id: params.session_id,
          kick_at   : parsed.data.kick_schedule,
        }),
        { status: 200, headers: hdrs },
      )

    }

    // - immediate path: enqueue final toast then force-expire. capture row id for delivery poll. - \\
    const __payload = JSON.stringify({ t: __title, d: __desc })
    let __row: Awaited<ReturnType<typeof outbound.outbound_enqueue>> | null = null
    try {
      __row = await outbound.outbound_enqueue({
        session_id: params.session_id,
        project_id: user.project_id,
        user_id   : user.id,
        // - structured payload: loader json-decodes for Title + Text. plain-string consumers see "title: desc". - \\
        payload   : __payload,
      })
    } catch (e) {
      console.log('[ - SESSION_ACTIONS - ] enqueue final toast failed:', (e as Error).message)
      // - non-fatal: still proceed with the shutdown - \\
    }

    // - snapshot WS state before notify_shutdown closes the socket; needed for the poll budget below. - \\
    const __ws_was_connected = ws_registry.has_socket(params.session_id)

    // - realtime push: drain + send via WebSocket then close the socket so the loader kicks instantly. - \\
    // - if no live socket exists this is a no-op and the next heartbeat 401 still triggers the kick.    - \\
    void ws_registry.notify_shutdown(params.session_id, __payload).catch(() => {})

    let __ok: boolean
    try {
      __ok = await sessions_dal.session_force_expire(params.session_id, user.project_id)
    } catch (e) {
      console.log('[ - SESSION_ACTIONS - ] force_expire failed:', (e as Error).message)
      return NextResponse.json(models.err_response('Failed to shutdown session', 'INTERNAL'), { status: 500, headers: hdrs })
    }

    if (!__ok) {
      return NextResponse.json(models.err_response('Session already inactive', 'NOT_FOUND'), { status: 404, headers: hdrs })
    }

    audit.audit_log({
      event   : 'auth.logout',
      metadata: {
        mode      : 'dashboard_session_shutdown',
        project_id: user.project_id,
        user_id   : user.id,
        session_id: params.session_id,
        owner_id,
      },
    })

    // - delivery: WS-connected → notify_shutdown's atomic drain marks delivered_at (poll resolves <1s). - \\
    // - HTTP-only → heartbeat now 401s without draining (session is expired), so the kick toast won't  - \\
    // - reach the loader; we report `delivered: false` immediately rather than block on a doomed poll.  - \\
    let __delivered = false
    if (__row && __ws_was_connected) {
      __delivered = await __wait_for_delivery(__row.id, __deliver_poll_ws_ms)
    }

    return NextResponse.json(
      models.ok_response({
        scheduled : false,
        shutdown  : true,
        delivered : __delivered,
        transport : __ws_was_connected ? 'websocket' : 'heartbeat',
        session_id: params.session_id,
      }),
      { status: 200, headers: hdrs },
    )

  }

  // !!! MESSAGE !!! \\
  // - actions === 'message' here (discriminated union) - \\
  const __title = parsed.data.title
  const __desc  = parsed.data.desc

  // - delayed delivery: not yet enforced server-side. we accept the field, log it, and enqueue now. - \\
  // - to enforce later, add a `deliver_at` column to script_outbound_messages and filter the drain. - \\
  const __scheduled_for_future = !!(parsed.data.schedule && parsed.data.schedule > __now_s)
  if (__scheduled_for_future) {
    console.log('[ - SESSION_ACTIONS - ] message schedule requested but not yet enforced; delivering immediately:', parsed.data.schedule)
  }

  // - capture the inserted row so we can poll its delivered_at after the push attempt - \\
  let __row: Awaited<ReturnType<typeof outbound.outbound_enqueue>>
  try {
    __row = await outbound.outbound_enqueue({
      session_id: params.session_id,
      project_id: user.project_id,
      user_id   : user.id,
      // - structured payload: loader json-decodes for Title + Text. plain-string consumers see "title: desc". - \\
      payload   : JSON.stringify({ t: __title, d: __desc }),
    })
  } catch (e) {
    console.log('[ - SESSION_ACTIONS - ] enqueue message failed:', (e as Error).message)
    return NextResponse.json(models.err_response('Failed to queue message', 'INTERNAL'), { status: 500, headers: hdrs })
  }

  // - realtime push: drain + send via WebSocket if loader is connected. atomic drain marks - \\
  // - delivered_at synchronously so the wait below resolves immediately when WS is alive.   - \\
  const __ws_connected = ws_registry.has_socket(params.session_id)
  await ws_registry.pump_session(params.session_id).catch(() => {})

  // - block until the loader's transport (WS push or HTTP heartbeat drain) marks delivered_at. - \\
  // - 5s when WS was open at action time, 25s otherwise (covers one full HTTP heartbeat tick).   - \\
  const __wait_ms   = __ws_connected ? __deliver_poll_ws_ms : __deliver_poll_http_ms
  const __delivered = await __wait_for_delivery(__row.id, __wait_ms)

  return NextResponse.json(
    models.ok_response({
      scheduled                 : __scheduled_for_future,
      queued                    : true,
      delivered                 : __delivered,
      transport                 : __ws_connected ? 'websocket' : 'heartbeat',
      session_id                : params.session_id,
      schedule_enforced         : false,
      schedule_enforcement_note : __scheduled_for_future
        ? 'schedule field accepted but not yet enforced; message delivered immediately'
        : undefined,
    }),
    { status: 200, headers: hdrs },
  )

}
