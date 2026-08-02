import { get_supabase }              from '@core/database/supabase'
import type { session_row }           from '@/models/db'
import { session_cache_seed,
         session_cache_invalidate,
         session_cache_invalidate_strict,
         session_cache_get,
         session_cache_refresh_ttl }    from '@core/cache/session_cache'
import { __hb_pg_write_threshold_s }   from '@/lib/constants'

// - throttle flag: opt-in via env so the heartbeat PG-write reduction ships DARK and can be reverted - \\
// - instantly (no redeploy) if the purge interaction ever misbehaves like the earlier P0.2 attempt.  - \\
const __session_refresh_throttle = process.env.SESSION_REFRESH_THROTTLE === 'on'

// - sessions DAL — ephemeral session state for pre-auth + active runs - \\
// - HWID binding is NOT the source of truth here; it lives on users (durable) - \\
// - if a session row vanishes, the users row keeps the binding intact - \\
// -                                                                                              - \\
// - heartbeat egress: a Redis row cache serves session_get (~99% hit). session_refresh can also      - \\
// - THROTTLE the per-beat PG write (SESSION_REFRESH_THROTTLE=on) — bump only the Redis TTL while the   - \\
// - row's expires_at is still > now + __hb_pg_write_threshold_s, write PG once it drops below. the      - \\
// - earlier P0.2 round skipped PG on ANY cache hit → unbounded drift → purge deleted live rows; the     - \\
// - threshold gate bounds the drift so that can't recur. graceful: Redis down → every path writes PG.   - \\

export interface session_create_input {
  session_id      : string
  project_id     ?: string | null
  script_id      ?: string | null
  user_id        ?: string | null
  key_id         ?: string | null
  hwid_hash      ?: string | null
  ip_hash        ?: string | null
  place_id       ?: string | null
  metadata       ?: Record<string, unknown> | null
  expires_at      : number    // - unix seconds - \\
  protocol_version: 'v8' | 'v9'
  auth_kind       : 'claimed' | 'ffa'
}

export interface active_session_target_snapshot {
  session_ids: string[]
  exact_count: number
  overflow   : boolean
}

type active_session_target_row = {
  session_id : string | null
  exact_count: number | string
}

const __session_id_pattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

function __safe_exact_count(value: unknown): number | null {

  const parsed = typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value
  return typeof parsed === 'number' && Number.isSafeInteger(parsed) && parsed >= 0
    ? parsed
    : null

}

/**
 * @description Converts a target RPC row set into a strict bounded exact-session snapshot.
 * @param {unknown} rows Raw PostgREST RPC rows.
 * @returns {active_session_target_snapshot} Validated snapshot.
 */
export function map_active_session_target_snapshot(rows: unknown): active_session_target_snapshot {

  if (!Array.isArray(rows) || rows.length === 0 || rows.length > 1000) {
    throw new Error('active-session target RPC returned an invalid row set')
  }

  for (const row of rows) {
    if (!row || typeof row !== 'object' || Array.isArray(row)
        || Object.keys(row).length !== 2
        || !Object.prototype.hasOwnProperty.call(row, 'session_id')
        || !Object.prototype.hasOwnProperty.call(row, 'exact_count')) {
      throw new Error('active-session target RPC returned an invalid row shape')
    }
  }

  const typed_rows  = rows as active_session_target_row[]
  const exact_count = __safe_exact_count(typed_rows[0]?.exact_count)
  if (exact_count == null) {
    throw new Error('active-session target RPC returned an invalid exact count')
  }

  if (exact_count === 0) {
    if (typed_rows.length !== 1 || typed_rows[0].session_id !== null) {
      throw new Error('active-session target RPC returned an invalid empty sentinel')
    }
    return { session_ids: [], exact_count: 0, overflow: false }
  }

  const session_ids: string[] = []
  const seen                  = new Set<string>()
  for (const row of typed_rows) {
    const row_count = __safe_exact_count(row.exact_count)
    if (row_count !== exact_count) {
      throw new Error('active-session target RPC returned inconsistent exact counts')
    }
    if (row.session_id == null) {
      throw new Error('active-session target RPC returned an unexpected empty sentinel')
    }
    if (!__session_id_pattern.test(row.session_id) || seen.has(row.session_id)) {
      throw new Error('active-session target RPC returned an invalid session identity')
    }
    seen.add(row.session_id)
    session_ids.push(row.session_id)
  }

  if (session_ids.length !== Math.min(exact_count, 1000)) {
    throw new Error('active-session target RPC returned an incomplete snapshot')
  }
  return {
    session_ids,
    exact_count,
    overflow: exact_count > session_ids.length,
  }

}

/**
 * @description insert a new session row with TTL. protocol_version is REQUIRED — the auth-time
 *   handler creating the session row stamps which protocol issued it. /v8/heartbeat refuses v9
 *   rows outright, /v8/auth/start refuses v9 rows, /v9/auth/start refuses v8 rows. without this
 *   tag a leaked v9 user_key let attackers downgrade to v8 to skip envelope HMAC verification.
 * @param {session_create_input} input
 * @returns {Promise<session_row>}
 */
export async function session_create(input: session_create_input): Promise<session_row> {

  const { data, error } = await get_supabase()
    .from('sessions')
    .insert({
      session_id      : input.session_id,
      project_id      : input.project_id ?? null,
      script_id       : input.script_id  ?? null,
      user_id         : input.user_id    ?? null,
      key_id          : input.key_id     ?? null,
      hwid_hash       : input.hwid_hash  ?? null,
      ip_hash         : input.ip_hash    ?? null,
      place_id        : input.place_id   ?? null,
      metadata        : input.metadata   ?? null,
      expires_at      : input.expires_at,
      started         : false,
      executions      : 0,
      protocol_version: input.protocol_version,
      auth_kind       : input.auth_kind,
    })
    .select()
    .single()

  if (error) throw error
  return data as session_row

}

/**
 * @description fetch a non-expired session row by session_id. Redis-first (round 8): the cached
 *   row carries the same TTL as the PG `expires_at` column (seeded at session_start, refreshed on
 *   heartbeat). cache hit → no PG roundtrip; cache miss → PG fallback + re-seed.
 * @param {string} session_id
 * @returns {Promise<session_row | null>}
 */
export async function session_get(session_id: string): Promise<session_row | null> {

  // - try Redis cache first. session_cache_get returns null on miss / Redis down. cached rows are - \\
  // - auto-evicted by TTL, so anything we get back is guaranteed to be "not expired" per the      - \\
  // - cached snapshot. PG fallback still does the > expires_at filter for safety.                  - \\
  const cached = await session_cache_get(session_id)
  if (cached) {
    // - extra safety: if cache somehow outlived the PG row's actual expiry (race during update),  - \\
    // - reject. expires_at is unix seconds matching server clock.                                  - \\
    const __now_s = Math.floor(Date.now() / 1000)
    if (cached.expires_at > __now_s) return cached
  }

  const __now = Math.floor(Date.now() / 1000)
  const { data, error } = await get_supabase()
    .from('sessions')
    .select('*')
    .eq('session_id', session_id)
    .gt('expires_at', __now)
    .maybeSingle()

  if (error) throw error
  const row = (data as session_row | null) ?? null

  // - seed cache for the WS-tick / heartbeat reads that will follow. TTL = remaining seconds until - \\
  // - expires_at, with a floor of 30s so we don't make tiny pointless cache rows.                    - \\
  if (row) {
    const ttl = Math.max(30, row.expires_at - __now)
    await session_cache_seed(row, ttl)
  }
  return row

}

/**
 * @description Reads one session directly from PostgreSQL for WebSocket admission policy evaluation.
 * @param {string} session_id Exact session identity.
 * @returns {Promise<session_row | null>} Current row without Redis participation or application-clock filtering.
 */
export async function session_get_for_policy_admission(session_id: string): Promise<session_row | null> {

  const { data, error } = await get_supabase()
    .from('sessions')
    .select('*')
    .eq('session_id', session_id)
    .maybeSingle()

  if (error) throw error
  return (data as session_row | null) ?? null

}

/**
 * @description atomically claim an unstarted session, set executions=1, and extend TTL
 * @param {string} session_id
 * @param {number} extend_s
 * @returns {Promise<session_row | null>}
 */
export async function session_start(

  session_id: string,
  extend_s  : number,

): Promise<session_row | null> {

  const __now        = Math.floor(Date.now() / 1000)
  const __expires_at = __now + extend_s

  const { data, error } = await get_supabase()
    .from('sessions')
    .update({ started: true, executions: 1, expires_at: __expires_at })
    .eq('session_id', session_id)
    .eq('started', false)
    .gt('expires_at', __now)
    .select()
    .maybeSingle()

  if (error) throw error
  const row = (data as session_row | null) ?? null

  // - P0.2: eagerly seed cache so the FIRST heartbeat already hits Redis (skip the PG fallback - \\
  // - on the first heartbeat after start). TTL matches the session's lifetime window.            - \\
  if (row) await session_cache_seed(row, extend_s)

  return row

}

/**
 * @description merge a metadata patch into the session's JSONB metadata.
 *   non-null patch values overwrite; null entries are skipped (preserves existing).
 *   `place_id` (top-level column) is also written when supplied so dashboards / analytics
 *   that read the column directly stay in sync.
 *   scoped by project_id so cross-tenant writes are impossible.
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

  // - drop null / undefined keys from patch so we don't clobber prior values. place_id STAYS in the - \\
  // - patch (so metadata.place_id is written, same as before) AND is mirrored to the top-level column - \\
  // - via p_place_id below.                                                                            - \\
  const __clean_patch: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(patch)) {
    if (v != null) __clean_patch[k] = v
  }

  // - top-level place_id column: only overwrite when supplied (non-empty string), else leave it as-is. - \\
  const __place_id = (typeof patch.place_id === 'string' && patch.place_id.length > 0) ? patch.place_id : null

  // - single atomic round-trip: Postgres merges metadata in-place via jsonb `||` (see migration 103),  - \\
  // - collapsing the old SELECT-merge-UPDATE into one UPDATE. project_id falsy → null → no scoping     - \\
  // - (matches the old `if (project_id)` guard); row absent / project mismatch → 0 rows, no error.      - \\
  const { error } = await get_supabase().rpc('session_merge_metadata', {
    p_session_id: session_id,
    p_project_id: project_id || null,
    p_patch     : __clean_patch,
    p_place_id  : __place_id,
  })
  if (error) throw error

  // - P0.2: cached row's metadata/place_id is now stale. invalidate so next heartbeat re-pulls   - \\
  // - from PG. cheap (one DEL) vs the alternative of caching every mutation back into Redis.      - \\
  await session_cache_invalidate(session_id)

}

/**
 * @description L-1 fix: clear `metadata.ws_token` so a leaked WS upgrade token cannot reconnect.
 *   used by notify_shutdown as a contract — every shutdown notification revokes the token alongside
 *   closing the live socket. session_set_metadata above filters null values (to avoid clobbering on
 *   partial patches), so this dedicated path explicitly strips the key from the merged object.
 * @param {string} session_id
 * @param {string} [expected_token_hash] Optional exact generation digest for conditional cleanup.
 * @returns {Promise<boolean>} True when the requested token is absent after the operation.
 */
export async function session_clear_ws_token(session_id: string, expected_token_hash?: string): Promise<boolean> {

  const { data, error } = await get_supabase().rpc('session_clear_ws_token_atomic', {
    p_session_id         : session_id,
    p_expected_token_hash: expected_token_hash ?? null,
  })
  if (error) throw error
  if (typeof data !== 'boolean') throw new Error('session token revocation RPC returned an invalid result')
  await session_cache_invalidate_strict(session_id)
  return data

}

/**
 * @description heartbeat keepalive: extend TTL only (caller must verify started=true).
 *   P0.2 (round 6): Redis-first — tries `EXPIRE sess:row:<id>` to atomically refresh the cached
 *   row's TTL. on hit: returns cached row with bumped expires_at, ZERO PG roundtrip. on miss
 *   (cache empty / Redis down): PG fallback runs the original UPDATE and seeds Redis for next
 *   heartbeat. graceful at every step.
 * @param {string} session_id
 * @param {number} extend_s
 * @returns {Promise<session_row | null>}
 */
export async function session_refresh(

  session_id      : string,
  extend_s        : number,
  known_expires_at?: number,

): Promise<session_row | null> {

  const __now        = Math.floor(Date.now() / 1000)
  const __expires_at = __now + extend_s

  // - THROTTLE (opt-in: SESSION_REFRESH_THROTTLE=on + caller passes the row's current expires_at).      - \\
  // - the heartbeat fires every ~20s per session; writing PG every beat was ~22% of ALL Supabase egress. - \\
  // - skip that write while expires_at is still comfortably ahead — bump only the Redis TTL (the real     - \\
  // - per-beat liveness signal). PG is rewritten once headroom drops below __hb_pg_write_threshold_s.      - \\
  // -                                                                                                       - \\
  // - WHY gate on known_expires_at (PG's OWN value), NOT just cache-liveness: the earlier P0.2 attempt      - \\
  // - skipped PG whenever the cache was warm → PG expires_at drifted UNBOUNDED → the pg_cron purge (DELETE  - \\
  // - WHERE expires_at < now, zero Redis visibility) deleted still-live rows = mass false-kicks. rewriting  - \\
  // - PG before headroom < threshold keeps PG > now+threshold while the session beats, so purge can never   - \\
  // - catch a live row. bounded drift, not unbounded — that's the fix the naive version lacked.             - \\
  if (
    __session_refresh_throttle &&
    known_expires_at != null &&
    known_expires_at - __now > __hb_pg_write_threshold_s
  ) {
    const __cached = await session_cache_refresh_ttl(session_id, extend_s, __expires_at)
    if (__cached) return __cached
    // - cache miss / Redis down → fall through to the authoritative PG write (current behavior) - \\
  }

  // - PG IS AUTHORITATIVE on this path. UPDATE PG so the dashboard list query (sessions_active_by_user, - \\
  // - hits PG directly) + the periodic purge (sessions_purge_expired) see the right expires_at. runs     - \\
  // - whenever throttle is off / no known_expires_at / row near expiry / Redis down — the throttle block  - \\
  // - above guarantees a live row's PG expires_at never lags far enough for the purge to delete it.       - \\
  const { data, error } = await get_supabase()
    .from('sessions')
    .update({ expires_at: __expires_at })
    .eq('session_id', session_id)
    .gt('expires_at', __now)
    .select()
    .maybeSingle()

  if (error) throw error
  const row = (data as session_row | null) ?? null

  // - PG row gone (purged / force-expired / deleted) — invalidate cache so a subsequent session_get - \\
  // - can't resurrect a ghost from Redis. the WS tick reads via session_get next, so this is what    - \\
  // - lets the orphan branch in server.ts fire and shut down the dangling socket.                    - \\
  if (!row) {
    await session_cache_invalidate(session_id).catch(() => {})
    return null
  }

  // - happy path: keep cache warm so the next read on the WS-tick / heartbeat path stays in Redis - \\
  // - and skips the PG round-trip.                                                                  - \\
  await session_cache_seed(row, extend_s)
  return row

}

/**
 * @description Stamps one legacy v9 session with its locked rollout authority marker.
 * @param {string} session_id Exact session identity.
 * @param {string} project_id Expected tenant identity.
 * @returns {Promise<'claimed' | 'ffa' | null>} Persisted marker or null when the row is ineligible.
 */
export async function session_stamp_auth_kind(

  session_id: string,
  project_id: string,

): Promise<'claimed' | 'ffa' | null> {

  const { data, error } = await get_supabase().rpc('v9_stamp_active_session_auth_kind', {
    p_session_id         : session_id,
    p_expected_project_id: project_id,
  })
  if (error) throw error
  if (data === 'claimed' || data === 'ffa') {
    await session_cache_invalidate(session_id)
    return data
  }
  if (data == null) return null
  throw new Error('active-session marker RPC returned an invalid authority kind')

}

/**
 * @description Returns a bounded exact-session snapshot for one user inside one project.
 * @param {string} user_id Exact claimed-user identity.
 * @param {string} project_id Exact tenant identity.
 * @returns {Promise<active_session_target_snapshot>} Validated target snapshot.
 */
export async function sessions_policy_targets_by_user(

  user_id   : string,
  project_id: string,

): Promise<active_session_target_snapshot> {

  const { data, error } = await get_supabase().rpc('v9_active_sessions_for_user', {
    p_user_id   : user_id,
    p_project_id: project_id,
  })
  if (error) throw error
  return map_active_session_target_snapshot(data)

}

/**
 * @description Returns one bounded exact-session snapshot for selected users inside one project.
 * @param {string[]} user_ids Exact claimed-user identities.
 * @param {string} project_id Exact tenant identity.
 * @returns {Promise<active_session_target_snapshot>} Validated target snapshot.
 */
export async function sessions_policy_targets_by_users(

  user_ids  : string[],
  project_id: string,

): Promise<active_session_target_snapshot> {

  const unique_user_ids = [...new Set(user_ids)]
  if (unique_user_ids.length === 0
      || unique_user_ids.length > 1000
      || unique_user_ids.some(user_id => !__session_id_pattern.test(user_id))) {
    throw new Error('active-session bulk-user target request is invalid')
  }
  const { data, error } = await get_supabase().rpc('v9_active_sessions_for_users', {
    p_user_ids  : unique_user_ids,
    p_project_id: project_id,
  })
  if (error) throw error
  return map_active_session_target_snapshot(data)

}

/**
 * @description Returns a bounded exact-session snapshot for one script inside one project.
 * @param {string} script_id Exact script identity.
 * @param {string} project_id Exact tenant identity.
 * @returns {Promise<active_session_target_snapshot>} Validated target snapshot.
 */
export async function sessions_policy_targets_by_script(

  script_id : string,
  project_id: string,

): Promise<active_session_target_snapshot> {

  const { data, error } = await get_supabase().rpc('v9_active_sessions_for_script', {
    p_script_id : script_id,
    p_project_id: project_id,
  })
  if (error) throw error
  return map_active_session_target_snapshot(data)

}

/**
 * @description Returns a bounded exact-session snapshot for every claimed v9 session in one project.
 * @param {string} project_id Exact tenant identity.
 * @returns {Promise<active_session_target_snapshot>} Validated target snapshot.
 */
export async function sessions_policy_targets_claimed_by_project(

  project_id: string,

): Promise<active_session_target_snapshot> {

  const { data, error } = await get_supabase().rpc('v9_active_claimed_sessions_for_project', {
    p_project_id: project_id,
  })
  if (error) throw error
  return map_active_session_target_snapshot(data)

}

/**
 * @description delete expired sessions in one batch (default 5000 oldest first).
 *   batching prevents long-running transactions on high-volume tables.
 * @param {number} limit - max rows to delete per call (default 5000)
 * @returns {Promise<void>}
 */
export async function sessions_purge_expired(limit = 5000): Promise<void> {

  const __now = Math.floor(Date.now() / 1000)

  // - fetch oldest expired session_ids up to limit, then delete by PK — avoids full-table lock - \\
  const { data, error: fetch_err } = await get_supabase()
    .from('sessions')
    .select('session_id')
    .lt('expires_at', __now)
    .order('expires_at', { ascending: true })
    .limit(limit)

  if (fetch_err) throw fetch_err
  if (!data?.length) return

  const ids = data.map((r: { session_id: string }) => r.session_id)

  const { error: del_err } = await get_supabase()
    .from('sessions')
    .delete()
    .in('session_id', ids)

  if (del_err) throw del_err

  // - invalidate cache for every purged id so the WS-tick / heartbeat path stops returning the    - \\
  // - now-deleted row from Redis. without this, a cached row whose TTL hasn't elapsed yet can     - \\
  // - keep a session "alive" in the WS registry while the dashboard list query already shows it     - \\
  // - as gone (PG and cache drifted apart).                                                          - \\
  await Promise.all(ids.map(id => session_cache_invalidate(id).catch(() => {})))

}

/**
 * @description list active (started, not expired) sessions for a given user_id
 * @param {string} user_id
 * @returns {Promise<session_row[]>}
 */
/**
 * @description active sessions for an ENTIRE project, grouped by user_id. used by the dashboard
 *   project listing to populate each row's `instance` (active-session) badge in one query.
 *
 *   PROJECT-SCOPED on purpose. the previous bulk variant took an array of every claimed user_id and
 *   ran `.in('user_id', [...])` — on a large project (e.g. 14k+ users) supabase-js encodes that as a
 *   multi-hundred-KB GET URL which the API gateway rejects (URI too long). the call threw, the
 *   dashboard swallowed it (.catch → empty map), and EVERY user showed no active-session badge even
 *   with live sessions. scoping by project_id keeps the query tiny (only the live sessions, a small
 *   set) and drops the giant id list. mirrors sessions_active_counts_by_project_ids.
 *
 *   NOTE: PostgREST caps the result at ~1000 rows; a project with >1000 concurrent active sessions
 *   would under-report the tail — acceptable for a badge, and far above the old per-id failure point.
 * @param {string} project_id
 * @returns {Promise<Map<string, session_row[]>>}
 */
export async function sessions_active_by_project_id(project_id: string): Promise<Map<string, session_row[]>> {

  const __out = new Map<string, session_row[]>()
  const __now = Math.floor(Date.now() / 1000)

  const { data, error } = await get_supabase()
    .from('sessions')
    .select('*')
    .eq('project_id', project_id)
    .eq('started', true)
    .gt('expires_at', __now)
    .order('expires_at', { ascending: false })

  if (error) throw error

  for (const __row of (data as session_row[]) ?? []) {
    if (!__row.user_id) continue
    const __existing = __out.get(__row.user_id)
    if (__existing) __existing.push(__row)
    else __out.set(__row.user_id, [__row])
  }
  return __out

}

/**
 * @description count the distinct Roblox uids each user has ever logged a session under.
 *   reads users.roblox_uids — a lifetime registry written by user_track_roblox_uid() at every
 *   successful /v8/start + /v9/start (whitelisted path). this is the source of truth instead of
 *   sessions.metadata.uid because sessions are auto-purged (sessions_purge_expired) and activity
 *   has 24h retention, so deriving from those tables makes the count silently regress over time.
 *   returns Map keyed by user_id; users with zero recorded uids are absent (treat as 0).
 * @param {string[]} user_ids
 * @returns {Promise<Map<string, number>>}
 */
export async function roblox_account_counts_by_user_ids(user_ids: string[]): Promise<Map<string, number>> {

  const __out = new Map<string, number>()
  if (user_ids.length === 0) return __out

  const { data, error } = await get_supabase()
    .from('users')
    .select('id, roblox_uids')
    .in('id', user_ids)

  if (error) throw error

  for (const __row of (data ?? []) as { id: string; roblox_uids: string[] | null }[]) {
    const __uids = __row.roblox_uids ?? []
    if (__uids.length > 0) __out.set(__row.id, __uids.length)
  }
  return __out

}

export async function sessions_active_by_user(user_id: string): Promise<session_row[]> {

  const __now = Math.floor(Date.now() / 1000)

  const { data, error } = await get_supabase()
    .from('sessions')
    .select('*')
    .eq('user_id', user_id)
    .eq('started', true)
    .gt('expires_at', __now)
    .order('expires_at', { ascending: false })

  if (error) throw error
  return (data as session_row[]) ?? []

}

// !!! v9 SESSION BINDING (heartbeat enforcement) !!! \\

/**
 * @description write the (ip_hash, hwid_hash, executor) tuple onto top-level columns at /v9/start.
 *   these columns are immutable from /actions (which only mutates metadata), so a bot/dashboard
 *   call cannot accidentally clear the binding. heartbeat compares against these on every call.
 *   L-2 note: `bound_executor` is AUDIT-ONLY — it is stashed for forensic correlation (which
 *   executor was used during the session) but is NOT part of the binding-equality check inside
 *   session_check_binding. enforcing executor equality would gate legitimate users on the
 *   client-supplied executor label (spoofable + can change mid-session if executor updates),
 *   without raising attacker cost (whoever has the binding can spoof the label too).
 * @param {string} session_id
 * @param {string} project_id - tenant scope guard
 * @param {{ ip_hash: string; hwid_hash: string; executor: string | null }} binding
 * @returns {Promise<boolean>} true when row was found and updated
 */
export async function session_set_binding(

  session_id : string,
  project_id : string,
  binding    : { ip_hash: string; hwid_hash: string; executor: string | null },

): Promise<boolean> {

  const { data, error } = await get_supabase()
    .from('sessions')
    .update({
      bound_ip_hash  : binding.ip_hash,
      bound_hwid_hash: binding.hwid_hash,
      bound_executor : binding.executor,
    })
    .eq('session_id', session_id)
    .eq('project_id', project_id)
    .select('session_id')
    .maybeSingle()

  if (error) throw error
  // - P0.2: binding fields are part of the cached row's shape; mutation = stale cache. - \\
  if (data) await session_cache_invalidate(session_id)
  return !!data

}

/**
 * @description update the bound IP hash when the session's device roams to a new network. called
 *   from heartbeat on 'ip_changed' result so subsequent heartbeats match without re-firing the
 *   ip_roamed audit entry. HWID stays immutable — only IP is mutable.
 * @param {string} session_id
 * @param {string} project_id
 * @param {string} new_ip_hash
 * @returns {Promise<void>}
 */
export async function session_update_bound_ip(
  session_id : string,
  project_id : string,
  new_ip_hash: string,
): Promise<void> {

  const { error } = await get_supabase()
    .from('sessions')
    .update({ bound_ip_hash: new_ip_hash })
    .eq('session_id', session_id)
    .eq('project_id', project_id)

  if (error) throw error
  await session_cache_invalidate(session_id)

}

/**
 * @description constant-time check of an inbound (ip_hash, hwid_hash) tuple against the values
 *   bound at /v9/start. returns 'unbound' for sessions created before migration 034 (or via v8) so
 *   callers can decide whether to fail-closed (v9 controllers) or skip the check (v8 fallback).
 *   the check uses Buffer.compare-style timing-safe equality at the application layer; the columns
 *   are already hashed (sha256 hex), so leaking length is non-meaningful.
 *   L-2 note: `bound_executor` is intentionally NOT part of this check — see session_set_binding
 *   above for the rationale. it stays as an audit-only column.
 * @param {string} session_id
 * @param {string} project_id
 * @param {{ ip_hash: string; hwid_hash: string }} probe
 * @returns {Promise<'match' | 'mismatch' | 'unbound' | 'not_found'>}
 */
export async function session_check_binding(

  session_id : string,
  project_id : string,
  probe      : { ip_hash: string; hwid_hash: string },

): Promise<'match' | 'mismatch' | 'ip_changed' | 'unbound' | 'not_found'> {

  const { data, error } = await get_supabase()
    .from('sessions')
    .select('bound_ip_hash, bound_hwid_hash')
    .eq('session_id', session_id)
    .eq('project_id', project_id)
    .maybeSingle()

  if (error) throw error
  if (!data) return 'not_found'

  const __ip_b   = data.bound_ip_hash   as string | null
  const __hwid_b = data.bound_hwid_hash as string | null

  // - v8 sessions or pre-migration rows have no binding; caller decides policy. - \\
  if (__ip_b == null || __hwid_b == null) return 'unbound'

  // - constant-time string comparison. lengths must match (both sha256 hex = 64 chars).      - \\
  // - if lengths somehow differ we treat as mismatch rather than throwing — fail-closed.     - \\
  // - IP + HWID are checked SEPARATELY so the caller can distinguish "IP roamed" (benign —   - \\
  // - mobile network switch, ISP DHCP renewal) from "HWID changed" (real tamper — different   - \\
  // - device using a stolen session). previous code merged both into one diff accumulator,    - \\
  // - so an innocent IP change triggered a permanent ban (false positive reported 2026-05-22). - \\
  const __hwid_len_ok = __hwid_b.length === probe.hwid_hash.length
  let __hwid_diff = __hwid_len_ok ? 0 : 1
  if (__hwid_len_ok) {
    for (let i = 0; i < __hwid_b.length; i++) __hwid_diff |= __hwid_b.charCodeAt(i) ^ probe.hwid_hash.charCodeAt(i)
  }
  if (__hwid_diff !== 0) return 'mismatch'

  // - HWID matches. IP may differ (roaming) — that's 'ip_changed', not a tamper signal.      - \\
  const __ip_len_ok = __ip_b.length === probe.ip_hash.length
  let __ip_diff = __ip_len_ok ? 0 : 1
  if (__ip_len_ok) {
    for (let i = 0; i < __ip_b.length; i++) __ip_diff |= __ip_b.charCodeAt(i) ^ probe.ip_hash.charCodeAt(i)
  }
  return __ip_diff === 0 ? 'match' : 'ip_changed'

}

/**
 * @description hard-delete a session row by session_id. used by the WS `sessionkill` path —
 *   the loader sends this frame the instant the LocalPlayer is removed from the Roblox game
 *   (PlayerRemoving / AncestryChanged), so the row should leave the DB immediately rather than
 *   linger as an expired ghost. NOT project-scoped because the only caller is the WS handler,
 *   which already authenticated the upgrade with the per-session ws_token.
 * @param {string} session_id
 * @returns {Promise<boolean>} true when a row was deleted, false when the session was already gone
 */
export async function session_delete_by_id(session_id: string): Promise<boolean> {

  const { data, error } = await get_supabase()
    .from('sessions')
    .delete()
    .eq('session_id', session_id)
    .select('session_id')
    .maybeSingle()

  if (error) throw error
  // - P0.2: invalidate cache so subsequent heartbeats fall through to PG (which returns null = - \\
  // - kick). without this, cached row TTL could keep the session alive in Redis after PG delete. - \\
  await session_cache_invalidate(session_id)
  return !!data

}

/**
 * @description force-expire a session by setting expires_at to past — next heartbeat returns 401.
 *   scoped by project_id so the bot can only kill sessions belonging to its own project.
 * @param {string} session_id
 * @param {string} project_id
 * @returns {Promise<boolean>} true when a row was actually expired, false when not found / already dead
 */
export async function session_force_expire(

  session_id: string,
  project_id: string,

): Promise<boolean> {

  const __past = Math.floor(Date.now() / 1000) - 1

  const { data, error } = await get_supabase()
    .from('sessions')
    .update({ expires_at: __past })
    .eq('session_id', session_id)
    .eq('project_id', project_id)
    .select('session_id')
    .maybeSingle()

  if (error) throw error
  // - P0.2: invalidate cache so cached row's TTL doesn't outlive the force-expire signal. - \\
  if (data) await session_cache_invalidate(session_id)
  return !!data

}

/**
 * @description fetch a session row by session_id without TTL filter — used by bot to inspect/operate
 *   on sessions regardless of liveness. scoped by project_id for ownership.
 * @param {string} session_id
 * @param {string} project_id
 * @returns {Promise<session_row | null>}
 */
export async function session_get_in_project(

  session_id: string,
  project_id: string,

): Promise<session_row | null> {

  const { data, error } = await get_supabase()
    .from('sessions')
    .select('*')
    .eq('session_id', session_id)
    .eq('project_id', project_id)
    .maybeSingle()

  if (error) throw error
  return (data as session_row | null) ?? null

}

/**
 * @description count active (started, not expired) sessions for a given script
 * @param {string} script_id
 * @returns {Promise<number>}
 */
export async function session_active_count_by_script(script_id: string): Promise<number> {

  const __now = Math.floor(Date.now() / 1000)

  const { count, error } = await get_supabase()
    .from('sessions')
    .select('*', { count: 'exact', head: true })
    .eq('script_id', script_id)
    .eq('started', true)
    .gt('expires_at', __now)

  if (error) return 0
  return count ?? 0

}

/**
 * @description bulk per-project active-session counts. uses RPC `sessions_active_counts_by_project_ids`
 *   (migration: 2026-05-26) which does count(*) GROUP BY server-side — bypasses the PostgREST 1000-row
 *   cap that previously silently truncated `.range(0, 49999)` queries. dashboard scripts-page card
 *   chips were under-reporting active sessions on projects with high concurrent load.
 *   returns a Map pre-seeded with 0 for every requested project so callers can index by id without null checks.
 * @param {string[]} project_ids
 * @returns {Promise<Map<string, number>>}
 */
export async function sessions_active_counts_by_project_ids(project_ids: string[]): Promise<Map<string, number>> {

  const __counts = new Map<string, number>()
  for (const __pid of project_ids) __counts.set(__pid, 0)
  if (project_ids.length === 0) return __counts

  const { data, error } = await get_supabase().rpc('sessions_active_counts_by_project_ids', {
    _project_ids: project_ids,
  })

  if (error) {
    console.log('[ - SESSIONS DAL - ] sessions_active_counts_by_project_ids RPC failed:', error.message)
    return __counts
  }

  for (const __row of (data ?? []) as { project_id: string; active_count: number | string }[]) {
    // - bigint comes back as string on some PostgREST configs; coerce defensively. - \\
    const __n = typeof __row.active_count === 'string' ? parseInt(__row.active_count, 10) : __row.active_count
    if (Number.isFinite(__n)) __counts.set(__row.project_id, __n)
  }
  return __counts

}

/**
 * @description active session counts grouped by script_id for the given projects — i.e. which
 *   scripts currently hold a live session. like sessions_active_counts_by_project_ids but rolled up
 *   per script. direct table read + JS group (no RPC). PostgREST caps the scan at ~1000 active rows,
 *   acceptable for a dashboard widget. sessions with a null script_id (pre-bind) are skipped.
 * @param {string[]} project_ids - the account's project ids; sessions are filtered to these.
 * @returns {Promise<Map<string, number>>} script_id → active session count
 */
export async function sessions_active_counts_by_script(project_ids: string[]): Promise<Map<string, number>> {

  const __counts = new Map<string, number>()
  if (project_ids.length === 0) return __counts

  const __now = Math.floor(Date.now() / 1000)

  const { data, error } = await get_supabase()
    .from('sessions')
    .select('script_id')
    .in('project_id', project_ids)
    .eq('started', true)
    .gt('expires_at', __now)

  if (error) {
    console.log('[ - SESSIONS DAL - ] sessions_active_counts_by_script query failed:', error.message)
    return __counts
  }

  for (const __row of (data ?? []) as { script_id: string | null }[]) {
    if (!__row.script_id) continue
    __counts.set(__row.script_id, (__counts.get(__row.script_id) ?? 0) + 1)
  }
  return __counts

}

/**
 * @description bulk-expire every active session for a single script. used by the dashboard's
 *   "Restart Script" action (kicks all loaders) and the scheduled-restart variant (set future expires_at).
 *   only touches rows where current expires_at > new value, so re-running with the same `at` is a no-op.
 *   scoped by project_id for ownership check.
 * @param {string} script_id
 * @param {string} project_id
 * @param {number} expires_at - unix seconds; pass `Date.now()/1000 - 1` for immediate restart
 * @param {'v8' | 'v9'} [protocol_version] Optional protocol-only compatibility scope.
 * @returns {Promise<number>} number of session rows updated
 */
export async function sessions_force_expire_by_script(

  script_id       : string,
  project_id      : string,
  expires_at      : number,
  protocol_version?: 'v8' | 'v9',

): Promise<number> {

  let query = get_supabase()
    .from('sessions')
    .update({ expires_at })
    .eq('script_id',  script_id)
    .eq('project_id', project_id)
    .eq('started',    true)
    .gt('expires_at', expires_at)

  if (protocol_version) query = query.eq('protocol_version', protocol_version)
  const { data, error } = await query.select('session_id')

  if (error) throw error

  // - invalidate each affected session's cached row. without this, actively-heartbeating loaders   - \\
  // - keep refreshing off the stale cache and never observe the new expiry (PG is only read on a    - \\
  // - cache miss) — i.e. the kick-all silently no-ops for live sessions.                            - \\
  const __rows = (data as { session_id: string }[] | null) ?? []
  await Promise.all(__rows.map((r) => session_cache_invalidate(r.session_id)))
  return __rows.length

}

/**
 * @description bulk force-expire every active session bound to any of the given user_ids within a
 *   project. used by the freeze action so a frozen key's live loader is kicked within one heartbeat
 *   instead of waiting for the next /init. mirrors sessions_force_expire_by_script (set expires_at to
 *   past + invalidate each affected session's cache so heartbeating loaders observe the kick).
 * @param {string[]} user_ids
 * @param {string}   project_id - tenant scope guard
 * @param {'v8' | 'v9'} [protocol_version] Optional protocol-only compatibility scope.
 * @returns {Promise<number>} number of session rows expired
 */
export async function sessions_force_expire_by_users(

  user_ids        : string[],
  project_id      : string,
  protocol_version?: 'v8' | 'v9',

): Promise<number> {

  if (user_ids.length === 0) return 0

  const __past = Math.floor(Date.now() / 1000) - 1

  let query = get_supabase()
    .from('sessions')
    .update({ expires_at: __past })
    .in('user_id',    user_ids)
    .eq('project_id', project_id)
    .gt('expires_at', __past)

  if (protocol_version) query = query.eq('protocol_version', protocol_version)
  const { data, error } = await query.select('session_id')

  if (error) throw error

  const __rows = (data as { session_id: string }[] | null) ?? []
  await Promise.all(__rows.map((r) => session_cache_invalidate(r.session_id)))
  return __rows.length

}

/**
 * @description force-expire every active session bound to a claimed key (user_id not null) in a
 *   project. backs "Freeze All" — after freezing every key, kick their live loaders. FFA sessions
 *   (no user_id) are left alone. best-effort like the per-user variant.
 * @param {string} project_id
 * @param {'v8' | 'v9'} [protocol_version] Optional protocol-only compatibility scope.
 * @returns {Promise<number>} number of session rows expired
 */
export async function sessions_force_expire_by_project(

  project_id      : string,
  protocol_version?: 'v8' | 'v9',

): Promise<number> {

  const __past = Math.floor(Date.now() / 1000) - 1

  let query = get_supabase()
    .from('sessions')
    .update({ expires_at: __past })
    .eq('project_id', project_id)
    .not('user_id', 'is', null)
    .gt('expires_at', __past)

  if (protocol_version) query = query.eq('protocol_version', protocol_version)
  const { data, error } = await query.select('session_id')

  if (error) throw error

  const __rows = (data as { session_id: string }[] | null) ?? []
  await Promise.all(__rows.map((r) => session_cache_invalidate(r.session_id)))
  return __rows.length

}

/**
 * @description list active (started, not expired) session IDs for a single script. used by the
 *   dashboard's "Restart Script" action to enumerate targets — the controller then enqueues a kick
 *   toast for each ID and pushes via WS before bulk-expiring. small projection (id + user_id only)
 *   keeps the payload tiny even with thousands of live sessions.
 * @param {string} script_id
 * @param {string} project_id
 * @returns {Promise<Array<{session_id: string; user_id: string | null}>>}
 */
export async function sessions_active_by_script(

  script_id : string,
  project_id: string,

): Promise<Array<{ session_id: string; user_id: string | null }>> {

  const __now = Math.floor(Date.now() / 1000)

  const { data, error } = await get_supabase()
    .from('sessions')
    .select('session_id, user_id')
    .eq('script_id',  script_id)
    .eq('project_id', project_id)
    .eq('started',    true)
    .gt('expires_at', __now)

  if (error) throw error
  return (data as { session_id: string; user_id: string | null }[] | null) ?? []

}

// - one live run, as the Active Accounts table needs it: who is running, on which Roblox account, in - \\
// - which executor, since when. metadata is the blob /v9/start writes (executor, uid, place_id...).   - \\
export interface session_live_row {
  session_id    : string
  user_id       : string | null
  bound_executor: string | null
  created_at    : string
  metadata      : Record<string, unknown> | null
}

export interface session_live_result {
  rows : session_live_row[]
  count: number
}

/**
 * @description live (started, unexpired) sessions for one script, newest first, capped. this is the
 *   ONLY source for "who is online right now" — a users-table read by last_seen would also list people
 *   who stopped playing hours ago.
 * @param {string} script_id
 * @param {number} limit - hard row cap.
 * @returns {Promise<session_live_result>} capped rows plus the exact total from the same query snapshot.
 */
export async function sessions_live_detail_by_script(script_id: string, limit: number): Promise<session_live_result> {

  const __now = Math.floor(Date.now() / 1000)

  const { data, count, error } = await get_supabase()
    .from('sessions')
    .select('session_id, user_id, bound_executor, created_at, metadata', { count: 'exact' })
    .eq('script_id', script_id)
    .eq('started',   true)
    .gt('expires_at', __now)
    .order('created_at', { ascending: false })
    .limit(limit)

  if (error) throw error
  return {
    rows : (data as session_live_row[] | null) ?? [],
    count: count ?? 0,
  }

}

/**
 * @description count of currently-active (started + non-expired) sessions for a user within one
 *   project. backs the project's `instance_limit` setting: if this count >= limit, reject the new
 *   /init before creating another session.
 * @param {string} user_id
 * @param {string} project_id
 * @returns {Promise<number>}
 */
export async function sessions_active_count_by_user_project(

  user_id   : string,
  project_id: string,

): Promise<number> {

  const __now = Math.floor(Date.now() / 1000)

  const { count, error } = await get_supabase()
    .from('sessions')
    .select('session_id', { count: 'exact', head: true })
    .eq('user_id',    user_id)
    .eq('project_id', project_id)
    .eq('started',    true)
    .gt('expires_at', __now)

  if (error) throw error
  return count ?? 0

}

/**
 * @description true when the user has at least one currently-active session whose ip_hash does NOT
 *   match the incoming one. backs the `allow_hwid_cloned_keys` setting: when that setting is OFF
 *   (default), each key is constrained to a single physical machine at a time, so a request from a
 *   different IP than the bound one should be rejected. when ON, this check is skipped so a key
 *   spoofed onto multiple VPSes with the same HWID can run in parallel.
 * @param {string} user_id
 * @param {string} project_id
 * @param {string} incoming_ip_hash
 * @returns {Promise<boolean>}
 */
export async function user_has_active_session_other_ip(

  user_id         : string,
  project_id      : string,
  incoming_ip_hash: string,

): Promise<boolean> {

  const __now = Math.floor(Date.now() / 1000)

  const { count, error } = await get_supabase()
    .from('sessions')
    .select('session_id', { count: 'exact', head: true })
    .eq('user_id',    user_id)
    .eq('project_id', project_id)
    .eq('started',    true)
    .neq('ip_hash',   incoming_ip_hash)
    .gt('expires_at', __now)

  if (error) throw error
  return (count ?? 0) > 0

}
