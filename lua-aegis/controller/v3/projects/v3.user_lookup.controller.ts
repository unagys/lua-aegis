import { NextRequest, NextResponse }                          from 'next/server'
import { accept_either_auth }                                 from '@core/security/accept_either_auth'
import { resolve_user_identifier }                            from '@core/security/resolve_user_identifier'
import { wait_for_session_terminated,
         wait_for_messages_delivered }                        from '@core/realtime/wait_for_session_terminated'
import { roblox_user_lookup }                                 from '@/controller/v3/roblox/v3.roblox_user.controller'
import * as projects                                          from '@core/database/dal/projects'
import * as users_dal                                         from '@core/database/dal/users'
import * as sessions_dal                                      from '@core/database/dal/sessions'
import { execution_effective_user_count }                     from '@core/database/dal/execution_resets'
import * as outbound                                          from '@core/database/dal/outbound_messages'
import * as roblox_places                                     from '@core/database/dal/roblox_places'
import { banned_hwid_remove }                                 from '@core/database/dal/banned_hwids'
import * as active_session_policy                             from '@core/security/active_session_policy'
import * as active_session_terminal                           from '@core/security/active_session_terminal'
import * as a7mc_dal                                          from '@core/database/dal/a7mc'
import { a7mc_script_allowed }                                from '@core/auth/a7mc_config'
import * as audit                                             from '@core/logger/audit'
import * as models                                            from '@/models'
import { make_endpoint_cache }                                from '@core/cache/_simple_endpoint_cache'
import type { project_with_scripts }                          from '@core/database/dal/projects'
import type { session_row }                                   from '@/models/db'

// - short TTL (15s) for user-stats · active_sessions can change rapidly. cache key uses raw_identifier - \\
// - (same user looked up by discord_id / user_id / script_key gets 3 entries, each 15s).                 - \\
const __user_stats_cache = make_endpoint_cache('projects:user_stats', 15)

// - identifier-flexible bot endpoints. all routes accept either discord_id, script_key, or user_id   - \\
// -  in the {raw_identifier} path segment; resolve_user_identifier dispatches to the right DAL.       - \\
// -                                                                                                   - \\
// -   GET  /api/v3/projects/{uuid}/users/{raw_identifier}                       → full user row        - \\
// -   POST /api/v3/projects/{uuid}/users/{raw_identifier}/shutdown?message=...  → sync shutdown all     - \\
// -   POST /api/v3/projects/{uuid}/users/{raw_identifier}/message?title=&message=… → sync toast all     - \\
// -                                                                                                    - \\
// - sync semantics: both shutdown and message poll the relevant table (sessions / outbound) until      - \\
// -  every target acknowledges or the 25s timeout elapses. response includes an `elapsed_time` field    - \\
// -  measured in milliseconds plus `pending` count for whatever didn't land in time.                    - \\

interface __ctx_ok {
  ok        : true
  account_id: string
  project   : project_with_scripts
  hdrs      : Record<string, string>
}

interface __ctx_err {
  ok      : false
  response: NextResponse
}

/**
 * @description bearer api_key gate + project ownership check.
 * @param {NextRequest} req
 * @param {string} project_uuid
 * @param {string} bucket
 * @returns {Promise<__ctx_ok | __ctx_err>}
 */
async function __bot_gate(

  req         : NextRequest,
  project_uuid: string,
  bucket      : string,

): Promise<__ctx_ok | __ctx_err> {

  const gate = await accept_either_auth(req, bucket, {
    permission: req.method === 'GET' ? 'users_view' : 'users_manage',
    project_id: project_uuid,
  })
  if (!gate.ok) return gate
  const { account_id, hdrs } = gate

  const project = await projects.project_by_id(project_uuid, account_id).catch(() => null)
  if (!project) {
    return {
      ok      : false,
      response: NextResponse.json(
        models.err_response('Project not found', 'NOT_FOUND'),
        { status: 404, headers: hdrs },
      ),
    }
  }

  return { ok: true, account_id, project, hdrs }

}

// !!! SESSION ENRICHMENT (shared by GET /users/{id} + GET /users/{id}/sessions) !!! \\

interface __enriched_session {
  session_id        : string
  place_id          : string | null
  place_name        : string | null
  expires_at        : number
  executions        : number
  started           : boolean
  script_id         : string | null
  script_name       : string | null
  script_version    : string | null
  hwid_hash         : string | null
  ip_hash           : string | null
  metadata          : Record<string, unknown> | null
  roblox_uid        : string | null   // - numeric Roblox userId extracted from metadata; lets the dashboard fetch its own profile/avatar - \\
  roblox_username   : string | null
  roblox_avatar_url : string | null
  // - extra fields the dashboard's session table reads; lifted from metadata when present - \\
  executor          : string | null
  device            : string | null
  region            : string | null
  created_at       ?: string
}

// - public Roblox headshot redirect — no API call needed, works for any valid uid. used as the     - \\
// -  Section accessory thumbnail in the bot's session detail view.                                   - \\
const __ROBLOX_HEADSHOT = 'https://www.roblox.com/headshot-thumbnail/image'

// - secret keys inside sessions.metadata that must NEVER leave the server. `ws_token` is the live - \\
// - WebSocket-upgrade credential (server.ts gates /ws/session on it) and `key` is the user's      - \\
// - script_key — neither has any reason to ride a REST payload (where it lands in bot logs /        - \\
// - proxy caches / browser devtools). any future secret added here stays contained.                 - \\
const __SESSION_METADATA_SECRET_KEYS = new Set(['ws_token', 'key'])

/**
 * @description strip known secret fields from a raw session metadata blob before echoing it in an
 *   API response. returns a NEW object (immutable) keeping only non-secret display fields.
 * @param {Record<string, unknown> | null | undefined} md  raw sessions.metadata
 * @returns {Record<string, unknown> | null}                sanitized copy, or null when absent
 */
function __sanitize_session_metadata(
  md: Record<string, unknown> | null | undefined,
): Record<string, unknown> | null {

  if (!md || typeof md !== 'object') return null
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(md)) {
    if (__SESSION_METADATA_SECRET_KEYS.has(k)) continue
    out[k] = v
  }
  return out

}

/**
 * @description map raw session rows to the enriched payload used by GET /users/{id} and
 *   GET /users/{id}/sessions. one DB round-trip for place names, one parallel batch for
 *   Roblox-username resolution on v8 sessions (v9 ships username in metadata so it skips).
 *   degrades gracefully — every enriched field is nullable.
 * @param {project_with_scripts} project
 * @param {session_row[]}        rows
 * @returns {Promise<__enriched_session[]>}
 */
async function __enrich_sessions(

  project: project_with_scripts,
  rows   : session_row[],

): Promise<__enriched_session[]> {

  if (rows.length === 0) return []

  // - script_id → { name, version } from project.scripts (already in scope from __bot_gate). - \\
  const __script_map = new Map<string, { name: string; version: string }>()
  for (const __s of project.scripts ?? []) {
    if (typeof __s.id === 'string') {
      __script_map.set(__s.id, { name: __s.name, version: __s.version })
    }
  }

  // - batch place-name lookup (1 DB round-trip, cached server-side for 7 days). - \\
  const __place_ids = Array.from(new Set(
    rows.map(r => r.place_id).filter((p): p is string => typeof p === 'string' && p.length > 0),
  ))
  const __place_map = __place_ids.length
    ? await roblox_places.resolve_place_names(__place_ids).catch(() => new Map<string, string>())
    : new Map<string, string>()

  // - parallel Roblox username resolution for sessions whose metadata didn't ship one (v8 path). - \\
  const __unresolved_uids = new Set<string>()
  for (const __r of rows) {
    const __md = (__r.metadata ?? {}) as Record<string, unknown>
    if (typeof __md.roblox_username === 'string' && __md.roblox_username.length > 0) continue
    if (typeof __md.uid === 'string' && /^\d+$/.test(__md.uid)) __unresolved_uids.add(__md.uid)
  }
  const __username_map = new Map<string, string>()
  await Promise.all(Array.from(__unresolved_uids).map(async uid => {
    const __r = await roblox_user_lookup(uid).catch(() => null)
    if (__r) __username_map.set(uid, __r.username)
  }))

  return rows.map(s => {
    const __md          = (s.metadata ?? {}) as Record<string, unknown>
    const __md_username = typeof __md.roblox_username === 'string' ? __md.roblox_username : null
    const __md_uid      = typeof __md.uid === 'string' && /^\d+$/.test(__md.uid) ? __md.uid : null
    const __script_meta = s.script_id ? __script_map.get(s.script_id) : undefined

    // - executor / device / region come from metadata when the loader populated them; cast through    - \\
    // -  __md keeps the typing tight while still handling missing fields gracefully (all return null). - \\
    const __md_executor = typeof __md.executor === 'string' ? __md.executor : null
    const __md_device   = typeof __md.device   === 'string' ? __md.device   : null
    const __md_region   = typeof __md.region   === 'string' ? __md.region   : null

    return {
      session_id        : s.session_id,
      place_id          : s.place_id ?? null,
      place_name        : s.place_id ? (__place_map.get(s.place_id) ?? null) : null,
      expires_at        : s.expires_at,
      executions        : s.executions,
      started           : s.started,
      script_id         : s.script_id   ?? null,
      script_name       : __script_meta?.name    ?? null,
      script_version    : __script_meta?.version ?? null,
      // - v9 sessions: bound_hwid_hash / bound_ip_hash hold the values captured at /v9/auth/start.   - \\
      // - v8 sessions: legacy hwid_hash / ip_hash columns (bound_* are null for those rows). prefer   - \\
      // - bound_* and fall through to the legacy column so v8 rows still show their values in the     - \\
      // - bot's fingerprint block + dashboard session table.                                          - \\
      hwid_hash         : s.bound_hwid_hash ?? s.hwid_hash ?? null,
      ip_hash           : s.bound_ip_hash   ?? s.ip_hash   ?? null,
      metadata          : __sanitize_session_metadata(s.metadata as Record<string, unknown> | null),
      roblox_uid        : __md_uid,
      roblox_username   : __md_username ?? (__md_uid ? (__username_map.get(__md_uid) ?? null) : null),
      roblox_avatar_url : __md_uid ? `${__ROBLOX_HEADSHOT}?userId=${__md_uid}&width=150&height=150&format=png` : null,
      executor          : __md_executor,
      device            : __md_device,
      region            : __md_region,
      created_at        : s.created_at,
    }
  })

}

// !!! GET — full user row by identifier !!! \\

/**
 * @description GET /api/v3/projects/:project_uuid/users/:raw_identifier — return the full user row.
 *   identifier may be discord_id (17-20 digits) | script_key (32 alnum) | user_id (UUID).
 * @param {NextRequest} req
 * @param {{ project_uuid: string; raw_identifier: string }} params
 * @returns {Promise<NextResponse>}
 */
export async function handle_user_get_by_identifier(

  req   : NextRequest,
  params: { project_uuid: string; raw_identifier: string },

): Promise<NextResponse> {

  const ctx = await __bot_gate(req, params.project_uuid, 'user_get')
  if (!ctx.ok) return ctx.response
  const { project, hdrs } = ctx

  const __resolved = await resolve_user_identifier(project.id, params.raw_identifier)
  if (!__resolved) {
    return NextResponse.json(
      models.err_response('No user matches this identifier in this project', 'NOT_FOUND'),
      { status: 404, headers: hdrs },
    )
  }

  // - inline active sessions for parity with §1.6 "full user data" expectation -\\
  const __sessions = await sessions_dal.sessions_active_by_user(__resolved.user.id).catch(() => [])
  const __enriched = await __enrich_sessions(project, __sessions)

  return NextResponse.json(
    models.ok_response({
      identifier   : { kind: __resolved.kind, raw: params.raw_identifier },
      user_data    : __resolved.user,
      sessions     : __enriched,
    }),
    { status: 200, headers: hdrs },
  )

}

// !!! POST shutdown — kill ALL active sessions for the user, sync wait !!! \\

/**
 * @description POST /api/v3/projects/:project_uuid/users/:raw_identifier/shutdown?message=...
 *   force-expires every active session for the resolved user. waits up to 25s for each session to
 *   fall off (loader detects expired on next heartbeat). optional ?message= query enqueues a toast
 *   alongside the shutdown so the user sees a reason in-game before disconnect.
 * @param {NextRequest} req
 * @param {{ project_uuid: string; raw_identifier: string }} params
 * @returns {Promise<NextResponse>}
 */
export async function handle_user_shutdown(

  req   : NextRequest,
  params: { project_uuid: string; raw_identifier: string },

): Promise<NextResponse> {

  const ctx = await __bot_gate(req, params.project_uuid, 'user_shutdown')
  if (!ctx.ok) return ctx.response
  const { account_id, project, hdrs } = ctx

  const __resolved = await resolve_user_identifier(project.id, params.raw_identifier)
  if (!__resolved) {
    return NextResponse.json(
      models.err_response('No user matches this identifier in this project', 'NOT_FOUND'),
      { status: 404, headers: hdrs },
    )
  }

  const __url     = new URL(req.url)
  const __message = __url.searchParams.get('message') ?? ''

  const __sessions = await sessions_dal.sessions_active_by_user(__resolved.user.id).catch(() => [])
  if (__sessions.length === 0) {
    return NextResponse.json(
      models.ok_response({
        message     : 'No active sessions',
        terminated  : 0,
        pending     : 0,
        elapsed_time: 0,
      }),
      { status: 200, headers: hdrs },
    )
  }

  const __session_ids: string[] = []

  // - optional pre-shutdown toast so the user gets a notice in-game -\\
  if (__message.trim().length > 0) {
    for (const __s of __sessions) {
      try {
        await outbound.outbound_enqueue({
          session_id: __s.session_id,
          project_id: project.id,
          user_id   : __resolved.user.id,
          payload   : __message.slice(0, 256),
        })
      } catch (e) {
        console.log('[ - USER_SHUTDOWN_TOAST - ]', (e as Error).message)
      }
    }
  }

  // - force-expire every session -\\
  for (const __s of __sessions) {
    try {
      await sessions_dal.session_force_expire(__s.session_id, project.id)
      __session_ids.push(__s.session_id)
    } catch (e) {
      console.log('[ - USER_SHUTDOWN_FORCE - ]', (e as Error).message)
    }
  }

  // - sync wait for the loader to self-terminate (or timeout) -\\
  const __summary = await wait_for_session_terminated(__session_ids, { timeout_ms: 25_000 })

  audit.audit_log({
    event   : 'auth.logout',
    metadata: {
      mode        : 'bot_user_shutdown',
      project_id  : project.id,
      user_id     : __resolved.user.id,
      identifier  : __resolved.kind,
      owner_id    : account_id,
      attempted   : __session_ids.length,
      terminated  : __summary.terminated,
      pending     : __summary.pending,
      elapsed_ms  : __summary.elapsed_ms,
    },
  })

  return NextResponse.json(
    models.ok_response({
      message     : __summary.pending === 0
        ? 'All sessions terminated'
        : `${__summary.terminated} terminated, ${__summary.pending} still pending after timeout`,
      terminated  : __summary.terminated,
      pending     : __summary.pending,
      elapsed_time: __summary.elapsed_ms,
    }),
    { status: 200, headers: hdrs },
  )

}

// !!! POST message — toast ALL active sessions for the user, sync wait !!! \\

/**
 * @description POST /api/v3/projects/:project_uuid/users/:raw_identifier/message?title=...&message=...
 *   enqueues a toast to every active session for the resolved user. waits up to 25s for the
 *   outbound queue to flush (loader picks up on next heartbeat).
 *   `message` is required; `title` is optional and concatenated as `"{title}\n{message}"`.
 * @param {NextRequest} req
 * @param {{ project_uuid: string; raw_identifier: string }} params
 * @returns {Promise<NextResponse>}
 */
export async function handle_user_message(

  req   : NextRequest,
  params: { project_uuid: string; raw_identifier: string },

): Promise<NextResponse> {

  const ctx = await __bot_gate(req, params.project_uuid, 'user_message')
  if (!ctx.ok) return ctx.response
  const { account_id, project, hdrs } = ctx

  const __url     = new URL(req.url)
  const __title   = (__url.searchParams.get('title')   ?? '').trim()
  const __body    = (__url.searchParams.get('message') ?? '').trim()

  if (!__body) {
    return NextResponse.json(
      models.err_response('`message` query parameter is required', 'VALIDATION'),
      { status: 422, headers: hdrs },
    )
  }

  const __payload = __title ? `${__title}\n${__body}`.slice(0, 256) : __body.slice(0, 256)

  const __resolved = await resolve_user_identifier(project.id, params.raw_identifier)
  if (!__resolved) {
    return NextResponse.json(
      models.err_response('No user matches this identifier in this project', 'NOT_FOUND'),
      { status: 404, headers: hdrs },
    )
  }

  const __sessions = await sessions_dal.sessions_active_by_user(__resolved.user.id).catch(() => [])
  if (__sessions.length === 0) {
    return NextResponse.json(
      models.ok_response({
        message     : 'No active sessions to message',
        delivered   : 0,
        pending     : 0,
        elapsed_time: 0,
      }),
      { status: 200, headers: hdrs },
    )
  }

  const __message_ids: string[] = []
  for (const __s of __sessions) {
    try {
      const __row = await outbound.outbound_enqueue({
        session_id: __s.session_id,
        project_id: project.id,
        user_id   : __resolved.user.id,
        payload   : __payload,
      })
      __message_ids.push(__row.id)
    } catch (e) {
      console.log('[ - USER_MESSAGE - ]', (e as Error).message)
    }
  }

  const __summary = await wait_for_messages_delivered(__message_ids, { timeout_ms: 25_000 })

  audit.audit_log({
    event   : 'user.update',
    metadata: {
      mode        : 'bot_user_message',
      project_id  : project.id,
      user_id     : __resolved.user.id,
      identifier  : __resolved.kind,
      owner_id    : account_id,
      attempted   : __message_ids.length,
      delivered   : __summary.delivered,
      pending     : __summary.pending,
      elapsed_ms  : __summary.elapsed_ms,
    },
  })

  return NextResponse.json(
    models.ok_response({
      message     : __summary.pending === 0
        ? 'All toasts delivered'
        : `${__summary.delivered} delivered, ${__summary.pending} still pending after timeout`,
      delivered   : __summary.delivered,
      pending     : __summary.pending,
      elapsed_time: __summary.elapsed_ms,
    }),
    { status: 200, headers: hdrs },
  )

}

// !!! POST reset-hwid — clear fingerprint on the resolved user !!! \\

/**
 * @description POST /api/v3/projects/:project_uuid/users/:raw_identifier/reset-hwid
 *   identifier-flexible HWID reset. clears the fingerprint on the users row, status → 'reset'.
 *   next execution rebinds. if the user redeemed but never executed (status='no_hwid'), responds
 *   with reset:false + no_hwid_yet:true (no-op, not an error).
 * @param {NextRequest} req
 * @param {{ project_uuid: string; raw_identifier: string }} params
 * @returns {Promise<NextResponse>}
 */
export async function handle_user_reset_hwid_v3(

  req   : NextRequest,
  params: { project_uuid: string; raw_identifier: string },

): Promise<NextResponse> {

  const ctx = await __bot_gate(req, params.project_uuid, 'user_reset_hwid')
  if (!ctx.ok) return ctx.response
  const { account_id, project, hdrs } = ctx

  const __resolved = await resolve_user_identifier(project.id, params.raw_identifier)
  if (!__resolved) {
    return NextResponse.json(
      models.err_response('No user matches this identifier in this project', 'NOT_FOUND'),
      { status: 404, headers: hdrs },
    )
  }

  const __user = __resolved.user
  const __scope_body = await req.clone().json().catch(() => null) as Record<string, unknown> | null
  const __a7mc_scope = __scope_body !== null
    && Object.keys(__scope_body).length === 3
    && __scope_body.scope === 'a7mc-desktop'
    && typeof __scope_body.script_id === 'string'
    && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(__scope_body.script_id)
    && typeof __scope_body.reason === 'string'
    && __scope_body.reason.length >= 1
    && __scope_body.reason.length <= 240
    && __scope_body.reason === __scope_body.reason.trim()
  const __has_scope = __scope_body !== null
    && Object.prototype.hasOwnProperty.call(__scope_body, 'scope')

  if (__has_scope && !__a7mc_scope) {
    return NextResponse.json(
      models.err_response('Invalid reset scope', 'BAD_REQUEST'),
      { status: 400, headers: hdrs },
    )
  }

  // - banned users can't lift the HWID gate via this endpoint. unblacklist first via POST /unban.    -\\
  // -  bot panels enforce the same rule client-side, but we re-check here so a direct API call from   -\\
  // -  outside the bot also gets rejected.                                                             -\\
  if (__user.status === 'banned') {
    return NextResponse.json(
      models.err_response('User is blacklisted — unban first via POST /users/{id}/unban', 'BANNED'),
      { status: 403, headers: hdrs },
    )
  }

  if (__a7mc_scope) {
    const __script_id = __scope_body.script_id as string
    const __reason    = __scope_body.reason as string
    if (__user.script_id !== __script_id || !a7mc_script_allowed(__script_id)) {
      return NextResponse.json(
        models.err_response('A7MC device scope is not allowed for this user', 'FORBIDDEN'),
        { status: 403, headers: hdrs },
      )
    }
    try {
      const __reset = await a7mc_dal.a7mc_reset_device(
        __user.id,
        project.id,
        __script_id,
        account_id,
        __reason,
      )
      if (!__reset) throw new Error('missing reset result')
      audit.audit_log({
        event   : 'hwid.reset',
        metadata: {
          mode            : 'a7mc_device_reset',
          project_id      : project.id,
          script_id       : __script_id,
          user_id         : __user.id,
          identifier      : __resolved.kind,
          owner_id        : account_id,
          revoked_sessions: __reset.revoked_sessions,
          generation      : __reset.generation,
        },
      })
      return NextResponse.json(
        models.ok_response({
          reset           : __reset.reset,
          scope           : 'a7mc-desktop',
          script_id       : __script_id,
          revoked_sessions: __reset.revoked_sessions,
          generation      : __reset.generation,
          user_id         : __user.id,
        }),
        { status: 200, headers: hdrs },
      )
    } catch (e) {
      console.log('[ - A7MC_RESET - ] failed:', (e as Error).message)
      return NextResponse.json(
        models.err_response('Failed to reset A7MC device', 'INTERNAL'),
        { status: 500, headers: hdrs },
      )
    }
  }

  if (__user.status === 'no_hwid') {
    return NextResponse.json(
      models.ok_response({ reset: false, no_hwid_yet: true, user_id: __user.id }),
      { status: 200, headers: hdrs },
    )
  }

  // - per-project gates: feature flag + cooldown. settings come straight from the project row's      - \\
  // - JSONB column so they reflect dashboard edits without cache lag.                                  - \\
  const __settings = await projects.project_settings_by_id(project.id).catch(() => null)

  // - allow_hwid_reset OFF: feature disabled at the project level. owner can still reset via direct   - \\
  // - DB / admin tooling; the user-facing reset paths (bot, dashboard button) are blocked.             - \\
  if (__settings && __settings.allow_hwid_reset === false) {
    return NextResponse.json(
      models.err_response('HWID reset is disabled for this project', 'FORBIDDEN'),
      { status: 403, headers: hdrs },
    )
  }

  // - hwid_reset_cd_h: minimum hours between resets. users.last_reset is the unix-seconds timestamp   - \\
  // - of the previous reset (populated by user_set_fingerprint when fingerprint flips to null). on a   - \\
  // - first-ever reset last_reset is null/0 and the check trivially passes.                            - \\
  const __cd_hours = __settings?.hwid_reset_cd_h ?? 0
  if (__cd_hours > 0 && __user.last_reset && __user.last_reset > 0) {
    const __now            = Math.floor(Date.now() / 1000)
    const __ready_at       = __user.last_reset + (__cd_hours * 3600)
    const __remaining_s    = __ready_at - __now
    if (__remaining_s > 0) {
      const __remaining_h  = Math.ceil(__remaining_s / 3600)
      return NextResponse.json(
        models.err_response(
          `HWID reset is on cooldown. Try again in about ${__remaining_h}h.`,
          'COOLDOWN',
        ),
        { status: 429, headers: hdrs },
      )
    }
  }

  // - stash the HWID we're about to clear. /v9/init reads this on the next rebind and fires the     - \\
  // - deferred HWID-reset alert webhook with BOTH old + new hashes side-by-side. captured BEFORE the - \\
  // - user_set_fingerprint(null) call because that clears fingerprint, losing the old value.          - \\
  const __old_hwid_v3 = __user.fingerprint ?? null

  try {
    await users_dal.user_set_fingerprint(__user.id, null)
  } catch (e) {
    console.log('[ - USER_RESET_HWID_V3 - ] failed:', (e as Error).message)
    return NextResponse.json(
      models.err_response('Failed to reset HWID', 'INTERNAL'),
      { status: 500, headers: hdrs },
    )
  }

  // - mark pending fire so /v9/init knows to send the deferred webhook on next rebind. fire-and-     - \\
  // - forget: the reset response should never block on a stash failure.                              - \\
  if (__old_hwid_v3) {
    void users_dal.user_set_pending_reset_log(__user.id, __old_hwid_v3)
  }

  audit.audit_log({
    event   : 'hwid.reset',
    metadata: {
      mode      : 'bot_user_reset_hwid',
      project_id: project.id,
      user_id   : __user.id,
      identifier: __resolved.kind,
      owner_id  : account_id,
    },
  })

  return NextResponse.json(
    models.ok_response({ reset: true, no_hwid_yet: false, user_id: __user.id }),
    { status: 200, headers: hdrs },
  )

}

// !!! GET stats — aggregated stats + active session count !!! \\

/**
 * @description GET /api/v3/projects/:project_uuid/users/:raw_identifier/stats
 *   identifier-flexible stats lookup. returns the same curated shape as the legacy
 *   by-discord/{id}/stats endpoint plus an `active_sessions` count derived from sessions_dal.
 * @param {NextRequest} req
 * @param {{ project_uuid: string; raw_identifier: string }} params
 * @returns {Promise<NextResponse>}
 */
export async function handle_user_stats_v3(

  req   : NextRequest,
  params: { project_uuid: string; raw_identifier: string },

): Promise<NextResponse> {

  const ctx = await __bot_gate(req, params.project_uuid, 'user_stats')
  if (!ctx.ok) return ctx.response
  const { project, hdrs } = ctx

  const __cache_id = `${project.id}:${params.raw_identifier}`
  const __cached   = await __user_stats_cache.get(__cache_id)
  if (__cached) {
    return NextResponse.json(
      models.ok_response(__cached as Record<string, unknown>),
      { status: 200, headers: hdrs },
    )
  }

  const __resolved = await resolve_user_identifier(project.id, params.raw_identifier)
  if (!__resolved) {
    return NextResponse.json(
      models.err_response('No user matches this identifier in this project', 'NOT_FOUND'),
      { status: 404, headers: hdrs },
    )
  }

  const __user     = __resolved.user
  const __now_s    = Math.floor(Date.now() / 1000)
  const __banned   = __user.status === 'banned' || (__user.ban_until != null && __user.ban_until > __now_s)
  const __sessions = await sessions_dal.sessions_active_by_user(__user.id).catch(() => [])
  const __effective_executions = await execution_effective_user_count(__user.id).catch(() => __user.total_executions)

  const __payload = {
    stats: {
      user_id         : __user.id,
      status          : __user.status,
      total_executions: __effective_executions,
      total_resets    : __user.total_resets,
      last_seen_at    : __user.last_seen_at  ?? null,
      last_executor   : __user.last_executor ?? null,
      last_place_id   : __user.last_place_id ?? null,
      key_expire      : __user.key_expire    ?? null,
      fingerprint_set : !!__user.fingerprint,
      key             : __user.user_key,
      last_reset_at   : __user.last_reset    ?? null,
      banned          : __banned,
      ban_reason      : __user.ban_reason    ?? null,
      user_note       : __user.note ?? __user.key_note ?? null,
      active_sessions : __sessions.length,
    },
  }

  await __user_stats_cache.seed(__cache_id, __payload)

  return NextResponse.json(
    models.ok_response(__payload),
    { status: 200, headers: hdrs },
  )

}

// !!! GET keys — every key (users row) a discord user holds in this project !!! \\

const __keys_discord_re = /^\d{17,20}$/

/**
 * @description GET /api/v3/projects/:project_uuid/users/:raw_identifier/keys
 *   list ALL keys a user holds in this project. a discord_id returns every row bound to it (powers
 *   the panel key-selector when allow_multiple_keys is on); a user_id / script_key resolves to that
 *   single row. always returns an array (empty when none).
 * @param {NextRequest} req
 * @param {{ project_uuid: string; raw_identifier: string }} params
 * @returns {Promise<NextResponse>}
 */
export async function handle_user_keys_list(

  req   : NextRequest,
  params: { project_uuid: string; raw_identifier: string },

): Promise<NextResponse> {

  const ctx = await __bot_gate(req, params.project_uuid, 'user_keys')
  if (!ctx.ok) return ctx.response
  const { project, hdrs } = ctx

  let __rows: users_dal.user_row[] = []
  try {
    if (__keys_discord_re.test(params.raw_identifier)) {
      __rows = await users_dal.users_all_by_discord(project.id, params.raw_identifier)
    } else {
      const __resolved = await resolve_user_identifier(project.id, params.raw_identifier)
      if (__resolved) __rows = [__resolved.user]
    }
  } catch (e) {
    console.log('[ - USER_KEYS - ]', (e as Error).message)
    return NextResponse.json(models.err_response('Failed to list keys', 'INTERNAL'), { status: 500, headers: hdrs })
  }

  const __keys = __rows.map(u => ({
    user_id        : u.id,
    user_key       : u.user_key,
    status         : u.status,
    key_expire     : u.key_expire ?? null,
    key_note       : u.key_note   ?? null,
    note           : u.note       ?? null,
    fingerprint_set: !!u.fingerprint,
    created_at     : u.created_at,
  }))

  return NextResponse.json(
    models.ok_response({ keys: __keys, total: __keys.length }),
    { status: 200, headers: hdrs },
  )

}

// !!! GET sessions — flat active session list for the resolved user !!! \\

/**
 * @description GET /api/v3/projects/:project_uuid/users/:raw_identifier/sessions
 *   identifier-flexible sessions lookup. returns flat session rows for the resolved user.
 *   shape mirrors §1.4 alias output (session_id + nested session_data) for client parity.
 * @param {NextRequest} req
 * @param {{ project_uuid: string; raw_identifier: string }} params
 * @returns {Promise<NextResponse>}
 */
export async function handle_user_sessions_v3(

  req   : NextRequest,
  params: { project_uuid: string; raw_identifier: string },

): Promise<NextResponse> {

  const ctx = await __bot_gate(req, params.project_uuid, 'user_sessions')
  if (!ctx.ok) return ctx.response
  const { project, hdrs } = ctx

  const __resolved = await resolve_user_identifier(project.id, params.raw_identifier)
  if (!__resolved) {
    return NextResponse.json(
      models.err_response('No user matches this identifier in this project', 'NOT_FOUND'),
      { status: 404, headers: hdrs },
    )
  }

  const __sessions = await sessions_dal.sessions_active_by_user(__resolved.user.id).catch(() => [])
  const __enriched = await __enrich_sessions(project, __sessions)

  // - enriched flat shape — adds place_name, script_name+version, hwid_hash, ip_hash, metadata,    - \\
  // -  resolved roblox_username (v8 sessions hit the cached Roblox proxy, v9 echo metadata).        - \\
  // -  bot's session detail renderer reads these fields directly; missing fields stay null.          - \\
  return NextResponse.json(
    models.ok_response({
      user_id : __resolved.user.id,
      sessions: __enriched,
    }),
    { status: 200, headers: hdrs },
  )

}

// !!! POST ban — set status='banned' on the resolved user !!! \\

/**
 * @description POST /api/v3/projects/:project_uuid/users/:raw_identifier/ban
 *   identifier-flexible ban. flips the users row to status='banned' and stores ban_reason. NOT
 *   destructive — for hard delete use DELETE /users (users_delete_v3). idempotent on already-
 *   banned rows: returns banned:true + already:true so callers know nothing changed.
 *   request body: { ban_reason?: string } — both fields optional.
 * @param {NextRequest} req
 * @param {{ project_uuid: string; raw_identifier: string }} params
 * @returns {Promise<NextResponse>}
 */
export async function handle_user_ban_v3(

  req   : NextRequest,
  params: { project_uuid: string; raw_identifier: string },

): Promise<NextResponse> {

  const ctx = await __bot_gate(req, params.project_uuid, 'user_ban')
  if (!ctx.ok) return ctx.response
  const { account_id, project, hdrs } = ctx

  const __resolved = await resolve_user_identifier(project.id, params.raw_identifier)
  if (!__resolved) {
    return NextResponse.json(
      models.err_response('No user matches this identifier in this project', 'NOT_FOUND'),
      { status: 404, headers: hdrs },
    )
  }

  const __user = __resolved.user

  // - body is optional. honored fields: ban_reason (string, ≤256 chars) + ban_until (unix seconds;   -\\
  // -  null/omit = permanent). unban_token is intentionally not exposed (used internally for the      -\\
  // -  v9 self-unban flow only).                                                                      -\\
  let __ban_reason: string | null = null
  let __ban_until : number | null = null
  try {
    const __ct = req.headers.get('content-type') ?? ''
    if (__ct.includes('application/json')) {
      const __body = (await req.json().catch(() => null)) as { ban_reason?: string; ban_until?: number } | null
      if (__body && typeof __body.ban_reason === 'string') {
        __ban_reason = __body.ban_reason.slice(0, 256)
      }
      // - ban_until must be a future-or-past unix-seconds integer. negative / non-finite numbers are   -\\
      // -  silently treated as permanent so a malformed body doesn't accidentally lift an expected ban. -\\
      if (__body && typeof __body.ban_until === 'number' && Number.isFinite(__body.ban_until) && __body.ban_until > 0) {
        __ban_until = Math.floor(__body.ban_until)
      }
    }
  } catch (e) {
    console.log('[ - USER_BAN_V3 - ] body parse:', (e as Error).message)
  }

  const __already_banned = __user.status === 'banned'

  if (!__already_banned) {
    try {
      await users_dal.user_ban({ user_id: __user.id, ban_reason: __ban_reason, ban_until: __ban_until })
    } catch (e) {
      console.log('[ - USER_BAN_V3 - ] failed:', (e as Error).message)
      return NextResponse.json(
        models.err_response('Failed to ban user', 'INTERNAL'),
        { status: 500, headers: hdrs },
      )
    }
  }
  try {
    if (active_session_policy.get_active_session_policy_mode() === 'on') {
      const [__targets] = await Promise.all([
        sessions_dal.sessions_policy_targets_by_user(__user.id, project.id),
        sessions_dal.sessions_force_expire_by_users([__user.id], project.id, 'v8'),
      ])
      await active_session_terminal.dispatch_active_session_terminal({
        project_id: project.id,
        policy    : active_session_policy.administrative_active_session_policy('user_banned'),
        targets   : __targets,
      })
    } else {
      await sessions_dal.sessions_force_expire_by_users([__user.id], project.id)
    }
  } catch (error) {
    console.log('[ - USER_BAN_V3 - ] active-session sweep failed:', (error as Error).message)
    audit.audit_log({
      event   : 'anomaly.detected',
      metadata: {
        result    : 'user_ban_v3_active_session_sweep_failed',
        user_id   : __user.id,
        project_id: project.id,
      },
    })
  }

  audit.audit_log({
    event   : 'user.update',
    metadata: {
      mode      : 'bot_user_ban',
      project_id: project.id,
      user_id   : __user.id,
      identifier: __resolved.kind,
      ban_reason: __ban_reason,
      ban_until : __ban_until,
      already   : __already_banned,
      owner_id  : account_id,
    },
  })

  return NextResponse.json(
    models.ok_response({ banned: true, already: __already_banned, user_id: __user.id }),
    { status: 200, headers: hdrs },
  )

}

// !!! POST unban — clear ban + remove orphaned banned_hwid !!! \\

/**
 * @description POST /api/v3/projects/:project_uuid/users/:raw_identifier/unban
 *   identifier-flexible unban. restores status='active' (or 'no_hwid' when fingerprint is null) +
 *   removes the orphaned banned_hwids row so the same machine isn't gated on next /v9/init. mirrors
 *   the cookie-side flow in v3.user_actions.controller (banned_hwid_remove on unban).
 *   no body. idempotent on already-unbanned rows.
 * @param {NextRequest} req
 * @param {{ project_uuid: string; raw_identifier: string }} params
 * @returns {Promise<NextResponse>}
 */
export async function handle_user_unban_v3(

  req   : NextRequest,
  params: { project_uuid: string; raw_identifier: string },

): Promise<NextResponse> {

  const ctx = await __bot_gate(req, params.project_uuid, 'user_unban')
  if (!ctx.ok) return ctx.response
  const { account_id, project, hdrs } = ctx

  const __resolved = await resolve_user_identifier(project.id, params.raw_identifier)
  if (!__resolved) {
    return NextResponse.json(
      models.err_response('No user matches this identifier in this project', 'NOT_FOUND'),
      { status: 404, headers: hdrs },
    )
  }

  const __user = __resolved.user

  if (__user.status !== 'banned' && __user.ban_until == null) {
    return NextResponse.json(
      models.ok_response({ unbanned: true, already: true, user_id: __user.id }),
      { status: 200, headers: hdrs },
    )
  }

  try {
    await users_dal.user_unban(__user.id)
    // - clear orphaned HWID blacklist row so the user can /v9/init from the same machine again.       -\\
    // - non-fatal: unban already succeeded; surface the failure in logs only.                          -\\
    if (__user.fingerprint) {
      await banned_hwid_remove(__user.project_id, __user.fingerprint).catch(e =>
        console.log('[ - USER_UNBAN_V3 - ] banned_hwid_remove failed:', (e as Error).message),
      )
    }
  } catch (e) {
    console.log('[ - USER_UNBAN_V3 - ] failed:', (e as Error).message)
    return NextResponse.json(
      models.err_response('Failed to unban user', 'INTERNAL'),
      { status: 500, headers: hdrs },
    )
  }

  audit.audit_log({
    event   : 'user.update',
    metadata: {
      mode      : 'bot_user_unban',
      project_id: project.id,
      user_id   : __user.id,
      identifier: __resolved.kind,
      owner_id  : account_id,
    },
  })

  return NextResponse.json(
    models.ok_response({ unbanned: true, already: false, user_id: __user.id }),
    { status: 200, headers: hdrs },
  )

}

// !!! GET get_sessions — query-string alias for §1.4 !!! \\

/**
 * @description GET /api/v3/projects/:project_uuid/users/get_sessions?discord_id=...
 *   alias matching the §1.4 spec shape — exposes the same data as
 *   /users/by-discord/{discord_id}/sessions but via query string. accepts the identifier under
 *   either ?discord_id= or ?identifier= so callers can use any of the three identifier kinds.
 * @param {NextRequest} req
 * @param {{ project_uuid: string }} params
 * @returns {Promise<NextResponse>}
 */
export async function handle_users_get_sessions_alias(

  req   : NextRequest,
  params: { project_uuid: string },

): Promise<NextResponse> {

  const ctx = await __bot_gate(req, params.project_uuid, 'users_get_sessions_alias')
  if (!ctx.ok) return ctx.response
  const { project, hdrs } = ctx

  const __url = new URL(req.url)
  const __raw = (__url.searchParams.get('discord_id') ?? __url.searchParams.get('identifier') ?? '').trim()
  if (!__raw) {
    return NextResponse.json(
      models.err_response('`discord_id` (or `identifier`) query parameter is required', 'VALIDATION'),
      { status: 422, headers: hdrs },
    )
  }

  const __resolved = await resolve_user_identifier(project.id, __raw)
  if (!__resolved) {
    return NextResponse.json(
      models.err_response('No user matches this identifier in this project', 'NOT_FOUND'),
      { status: 404, headers: hdrs },
    )
  }

  const __sessions = await sessions_dal.sessions_active_by_user(__resolved.user.id).catch(() => [])

  return NextResponse.json(
    models.ok_response({
      user_id : __resolved.user.id,
      sessions: __sessions.map(s => ({
        session_id  : s.session_id,
        session_data: {
          place_id   : s.place_id,
          expires_at : s.expires_at,
          executions : s.executions,
          started    : s.started,
          script_id  : s.script_id ?? null,
          metadata   : __sanitize_session_metadata(s.metadata as Record<string, unknown> | null),
          created_at : s.created_at,
        },
      })),
    }),
    { status: 200, headers: hdrs },
  )

}
