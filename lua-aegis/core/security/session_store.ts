// - whitelist session store — Supabase-backed via dedicated sessions table - \\
// - all functions are async; callers must await them - \\
// - HWID binding lives on users (durable). sessions just reference user_id - \\

import * as sessions_dal from '@core/database/dal/sessions'
import { proj_users_cache_invalidate_project } from '@core/cache/projects_users_cache'
import type { session_row } from '@/models/db'

// - public shape consumed by v8 controllers (kept stable, callsites unchanged) - \\
export interface whitelist_session {
  session_id  : string
  script_uuid : string
  key         : string
  hwid        : string
  key_id      : string | null   // - null for FFA sessions - \\
  user_id     : string | null   // - null for FFA sessions; FK to users (durable hwid binding) - \\
  project_id  : string | null
  key_label   : string
  executions  : number
  created_at  : number   // - unix seconds - \\
  expires_at  : number   // - unix seconds - \\
  started     : boolean
  // - which auth protocol issued this session row. used by v8/v9 controllers to refuse cross- - \\
  // - protocol activation (closes the v9 → v8 downgrade that bypassed envelope HMAC).          - \\
  protocol_version?: 'v8' | 'v9' | null
  auth_kind      ?: 'claimed' | 'ffa' | null
  // - raw metadata JSONB (executor, uid, region, ws_token, kick_at/key, roblox_username, etc).   - \\
  // - exposed so v9 controllers can read data-only fields like roblox_username on tamper sites    - \\
  // - without an extra round-trip to sessions_dal.session_get. optional on the create-input shape  - \\
  // - so existing call sites that don't supply it stay valid; __row_to_session always populates it. - \\
  metadata   ?: Record<string, unknown> | null
}

/**
 * @description shape a sessions row back into the public whitelist_session contract
 * @param {session_row} row
 * @returns {whitelist_session}
 */
function __row_to_session(row: session_row): whitelist_session {

  const __metadata  = row.metadata ?? null
  const __key_value = typeof __metadata?.key       === 'string' ? __metadata.key       : ''
  const __key_label = typeof __metadata?.key_label === 'string' ? __metadata.key_label : ''

  return {
    session_id      : row.session_id,
    script_uuid     : row.script_id   ?? '',
    key             : __key_value,
    hwid            : row.hwid_hash   ?? '',
    key_id          : row.key_id      ?? null,
    user_id         : row.user_id     ?? null,
    project_id      : row.project_id  ?? null,
    key_label       : __key_label,
    executions      : row.executions,
    created_at      : Math.floor(new Date(row.created_at).getTime() / 1000),
    expires_at      : row.expires_at,
    started         : row.started,
    protocol_version: row.protocol_version ?? null,
    auth_kind       : row.auth_kind ?? null,
    metadata        : __metadata,
  }

}

/**
 * @description create a new whitelist session with TTL, persisted to sessions table
 * @param {Omit<whitelist_session, 'executions' | 'created_at' | 'started'>} data
 * @param {Record<string, unknown>} [extra_metadata] - extra metadata folded straight into the INSERT
 *   (e.g. v9 /init's loader_version / roblox_username / job_id) so the caller skips a follow-up
 *   read-modify-write session_set_metadata round-trip. null / undefined values are dropped to mirror
 *   session_set_metadata (never writes a clobbering null).
 * @returns {Promise<whitelist_session>}
 */
export async function session_create(

  data           : Omit<whitelist_session, 'executions' | 'created_at' | 'started' | 'auth_kind'>,
  extra_metadata?: Record<string, unknown>,

): Promise<whitelist_session> {

  // - base metadata stamped at insert time. fold any caller-supplied extras in here (dropping null /  - \\
  // - undefined so a partial patch can't clobber) instead of a second UPDATE — the row is brand new,  - \\
  // - so there is nothing to merge against and the read-modify-write is pure waste.                    - \\
  const __metadata: Record<string, unknown> = { key: data.key, key_label: data.key_label }
  const __auth_kind = data.user_id != null
    ? 'claimed'
    : data.key_id == null && data.key_label === 'ffa'
      ? 'ffa'
      : null
  if (!__auth_kind) throw new Error('session authority could not be derived from its authenticated path')
  if (extra_metadata) {
    for (const [k, v] of Object.entries(extra_metadata)) {
      if (v != null) __metadata[k] = v
    }
  }

  // - protocol_version is required by the DAL; default to 'v8' for legacy callers that haven't     - \\
  // - been updated yet (v8 paths). v9 callers MUST pass protocol_version: 'v9' on data so we tag    - \\
  // - the row correctly and the cross-protocol guards in /v8/* know to refuse it.                    - \\
  await sessions_dal.session_create({
    session_id      : data.session_id,
    project_id      : data.project_id,
    script_id       : data.script_uuid,
    user_id         : data.user_id,
    key_id          : data.key_id,
    hwid_hash       : data.hwid,
    expires_at      : data.expires_at,
    metadata        : __metadata,
    protocol_version: data.protocol_version ?? 'v8',
    auth_kind       : __auth_kind,
  })

  // - bust the proj-users list cache so dashboard's "Active Sessions" / "Active Instances" counts     - \\
  // - tidak stuck 60s setelah session baru created. fire-and-forget — kalau Redis down ya skip,        - \\
  // - TTL ceiling tetap jalan sebagai fallback. project_id nullable on FFA-shaped data tapi practical - \\
  // - selalu set sebelum session_create — guard saja biar TS happy.                                    - \\
  if (data.project_id) void proj_users_cache_invalidate_project(data.project_id)

  return {
    ...data,
    executions: 0,
    created_at: Math.floor(Date.now() / 1000),
    started   : false,
    auth_kind : __auth_kind,
  }

}

/**
 * @description get a session by ID, returns null if not found or expired
 * @param {string} session_id
 * @returns {Promise<whitelist_session | null>}
 */
export async function session_get(session_id: string): Promise<whitelist_session | null> {

  const row = await sessions_dal.session_get(session_id)
  return row ? __row_to_session(row) : null

}

/**
 * @description Reads one session directly from PostgreSQL for database-time policy admission.
 * @param {string} session_id Exact session identity.
 * @returns {Promise<whitelist_session | null>} Current session without cache or application-clock filtering.
 */
export async function session_get_for_policy_admission(session_id: string): Promise<whitelist_session | null> {

  const row = await sessions_dal.session_get_for_policy_admission(session_id)
  return row ? __row_to_session(row) : null

}

/**
 * @description mark session as started, increment executions, extend TTL by seconds
 * @param {string} session_id
 * @param {number} extend_s   - seconds to extend TTL
 * @returns {Promise<whitelist_session | null>}
 */
export async function session_start(

  session_id: string,
  extend_s  : number,

): Promise<whitelist_session | null> {

  const row = await sessions_dal.session_start(session_id, extend_s)
  return row ? __row_to_session(row) : null

}

/**
 * @description refresh session TTL (heartbeat); returns null if expired/not started
 * @param {string} session_id
 * @param {number} extend_s
 * @param {boolean} [known_started] - skip the started re-read when the caller already loaded the row
 * @param {number} [known_expires_at] - row's current expires_at; enables the DAL per-beat PG-write throttle
 * @returns {Promise<whitelist_session | null>}
 */
export async function session_refresh(

  session_id      : string,
  extend_s        : number,
  known_started   ?: boolean,   // - skip the started-check read when the caller already loaded the row - \\
  known_expires_at?: number,    // - row's current expires_at — lets the DAL throttle the per-beat PG write - \\

): Promise<whitelist_session | null> {

  // - only refresh sessions that have been started. /heartbeat already fetched the row a moment ago, - \\
  // - so it passes the started flag to skip a redundant session_get; other callers re-read.           - \\
  if (known_started !== undefined) {
    if (!known_started) return null
  } else {
    const current_row = await sessions_dal.session_get(session_id)
    if (!current_row || !current_row.started) return null
  }

  const refreshed_row = await sessions_dal.session_refresh(session_id, extend_s, known_expires_at)
  return refreshed_row ? __row_to_session(refreshed_row) : null

}

/**
 * @description merge a metadata patch onto a session and (when supplied) write place_id to the
 *   top-level column. used by /api/v8/auth/start to enrich the session with the executor /
 *   roblox uid / device / region info that arrives via the encrypted `i=` param.
 * @param {string} session_id
 * @param {string | null | undefined} project_id
 * @param {Record<string, unknown> & { place_id?: string | null }} patch
 * @returns {Promise<void>}
 */
export async function session_set_metadata(

  session_id : string,
  project_id : string | null | undefined,
  patch      : Record<string, unknown> & { place_id?: string | null },

): Promise<void> {

  await sessions_dal.session_set_metadata(session_id, project_id, patch)

}

/**
 * @description delete all expired sessions — safe to call anytime, only touches expired rows
 * @returns {Promise<void>}
 */
export async function purge_expired(): Promise<void> {

  await sessions_dal.sessions_purge_expired()

}
