import { get_supabase }                                              from '@core/database/supabase'
import type { user_row, user_row_slim, user_macro_feed, user_status, unused_key_row } from '@/models/db'
import {
  users_active_cache_get,
  users_active_cache_seed,
  users_active_cache_invalidate,
} from '@core/cache/reward_cache'
import {
  proj_users_cache_invalidate_project,
  proj_users_cache_invalidate_user,
} from '@core/cache/projects_users_cache'
import {
  users_macro_cache_get,
  users_macro_cache_seed,
  users_macro_cache_invalidate,
} from '@core/cache/users_macro_cache'
import { session_cache_invalidate } from '@core/cache/session_cache'
import { record_cache_hit, record_cache_miss } from '@core/cache/_metrics'

// - PATTERN A — DAL-side cache invalidation. every write fn below calls one of these helpers   - \\
// - before returning, so the per-project user-list cache is ALWAYS busted on mutation. mirrors  - \\
// - the script_cache pattern in dal/projects.ts. controllers MUST NOT call these — duplicate    - \\
// - invalidation = wasted Redis round-trips. exempt: high-frequency counters (exec, last_exec)  - \\
// - skip invalidation entirely — they'd thrash the cache for sub-second updates that nobody     - \\
// - looks at in the list view.                                                                   - \\
const __invalidate_project = (project_id: string)        => void proj_users_cache_invalidate_project(project_id).catch(() => {})
// - __invalidate_user busts BOTH the per-project list key AND the per-user macro-feed key (users:    - \\
// - macro:{id}). the macro DEL is by-id (no extra DB round-trip). every writer that mutates a field  - \\
// - surfaced in user_macro_feed routes through here.                                                  - \\
const __invalidate_user    = (user_id   : string)        => {
  void proj_users_cache_invalidate_user(user_id).catch(() => {})
  void users_macro_cache_invalidate    (user_id).catch(() => {})
}

// - users DAL — durable claimed-key registry (one row per project_id + user_key) - \\
// - lifecycle: row enters here via user_claim_key when a key is first executed - \\
// -                                                                                              - \\
// - Round 8 (item 3): `users_active_for_reward` is Redis-cached (60s TTL) per (reward_id,        - \\
// - identity). hot path at /api/v3/r/<slug>/start — previously hit PG twice per visitor (extend  - \\
// - resolve + cap check), now single PG read cached for 60s. invalidate at /finish whenever a    - \\
// - row is inserted or extended via user_create_from_reward / user_renew_for_reward /             - \\
// - user_extend_expire. ~18 GB/month egress saving at 100K visitors/day.                          - \\

export type { user_row, user_row_slim, user_macro_feed, user_status, unused_key_row }

// - explicit column set for user_macro_feed_by_id. egress-narrow read for the display/macro/webhook  - \\
// - hot paths (auth_init / auth_start / tamper). keep in sync with the user_macro_feed interface.     - \\
const __macro_feed_cols =
  'id, user_key, discord_id, discord_username, discord_avatar, note, total_executions, total_resets, total_sessions, last_executor, pending_reset_old_hwid'

// !!! READS !!! \\

/**
 * @description fetch a single user by id
 * @param {string} id
 * @returns {Promise<user_row | null>}
 */
export async function user_by_id(id: string): Promise<user_row | null> {

  const { data, error } = await get_supabase()
    .from('users')
    .select('*')
    .eq('id', id)
    .maybeSingle()

  if (error) throw error
  return (data as user_row | null) ?? null

}

/**
 * @description narrow display/macro read of a user by id — only the columns the loader auth display
 *   (LGS_* macros) + the exec/tamper webhooks actually read. ~11 cols instead of the full ~25, so it
 *   cuts Supabase egress on the hottest auth read (~100K+/day). returns the `user_macro_feed` shape so
 *   the compiler enforces the column list. NEVER use this for an auth/ban/expiry/ownership decision —
 *   those must read the full row fresh via user_by_id (this read is the one we Redis-cache).
 * @param {string} id
 * @returns {Promise<user_macro_feed | null>}
 */
export async function user_macro_feed_by_id(id: string): Promise<user_macro_feed | null> {

  // - cache-aside: served from Redis (users:macro:{id}, 60s TTL) until any mutation invalidates it.  - \\
  // - on hit we skip the PG read entirely (the egress win). null hit ≠ cached: a real null row isn't  - \\
  // - cached, so a freshly-created user resolves on the next read.                                     - \\
  const __cached = await users_macro_cache_get(id)
  if (__cached) {
    record_cache_hit('users:macro')
    return __cached
  }
  record_cache_miss('users:macro')

  const { data, error } = await get_supabase()
    .from('users')
    .select(__macro_feed_cols)
    .eq('id', id)
    .maybeSingle()

  if (error) throw error
  const __row = (data as user_macro_feed | null) ?? null
  if (__row) void users_macro_cache_seed(__row).catch(() => {})
  return __row

}

/**
 * @description look up a user by (project_id, user_key) — primary lookup for the auth flow
 * @param {string} project_id
 * @param {string} user_key
 * @returns {Promise<user_row | null>}
 */
export async function user_by_key(

  project_id: string,
  user_key  : string,

): Promise<user_row | null> {

  const { data, error } = await get_supabase()
    .from('users')
    .select('*')
    .eq('project_id', project_id)
    .eq('user_key',   user_key)
    .maybeSingle()

  if (error) throw error
  return (data as user_row | null) ?? null

}

/**
 * @description global user_key lookup (across all projects). returns the first match.
 *   used by bot integrations that revoke by key without knowing the project.
 *   key collisions across projects are astronomically unlikely with 32-char random keys.
 * @param {string} user_key
 * @returns {Promise<user_row | null>}
 */
export async function user_by_key_global(user_key: string): Promise<user_row | null> {

  const { data, error } = await get_supabase()
    .from('users')
    .select('*')
    .eq('user_key', user_key)
    .limit(1)
    .maybeSingle()

  if (error) throw error
  return (data as user_row | null) ?? null

}

/**
 * @description look up a user by (project_id, fingerprint)
 * @param {string} project_id
 * @param {string} fingerprint - HWID hash
 * @returns {Promise<user_row | null>}
 */
export async function user_by_fingerprint(

  project_id : string,
  fingerprint: string,

): Promise<user_row | null> {

  const { data, error } = await get_supabase()
    .from('users')
    .select('*')
    .eq('project_id',  project_id)
    .eq('fingerprint', fingerprint)
    .maybeSingle()

  if (error) throw error
  return (data as user_row | null) ?? null

}

/**
 * @description look up a user by (project_id, discord_id). prefers the LEGACY row (reward_id IS
 *   NULL, i.e. bot-issued / /redeem key) so existing callers (resolve_user_identifier, bot users
 *   controller) keep finding the canonical bot user. only falls back to reward-issued rows when
 *   the legacy row doesn't exist — and even then returns the most recent one.
 *
 *   reward-issued rows are no longer unique per (project, discord, reward) since migration 056,
 *   so multiple may exist. callers that need a specific reward row should use users_active_for_
 *   reward instead.
 * @param {string} project_id
 * @param {string} discord_id - discord snowflake
 * @returns {Promise<user_row | null>}
 */
export async function user_by_discord(

  project_id: string,
  discord_id: string,

): Promise<user_row | null> {

  const sb = get_supabase()

  // - try legacy first (bot / redeem rows): reward_id IS NULL. - \\
  const { data: legacy, error: legacy_err } = await sb
    .from('users')
    .select('*')
    .eq('project_id', project_id)
    .eq('discord_id', discord_id)
    .is('reward_id',  null)
    .limit(1)
    .maybeSingle()
  if (legacy_err) throw legacy_err
  if (legacy) return legacy as user_row

  // - fallback: most recent reward-issued row. - \\
  const { data, error } = await sb
    .from('users')
    .select('*')
    .eq('project_id', project_id)
    .eq('discord_id', discord_id)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()

  if (error) throw error
  return (data as user_row | null) ?? null

}

/**
 * @description list EVERY row (key) a discord user holds in this project. unlike user_by_discord
 *   (which returns a single canonical row), this returns all keys — powers the panel key-selector
 *   when allow_multiple_keys is on. oldest-first so the list order is stable across calls.
 * @param {string} project_id
 * @param {string} discord_id - discord snowflake
 * @returns {Promise<user_row[]>} empty when the user holds no keys
 */
export async function users_all_by_discord(

  project_id: string,
  discord_id: string,

): Promise<user_row[]> {

  const { data, error } = await get_supabase()
    .from('users')
    .select('*')
    .eq('project_id', project_id)
    .eq('discord_id', discord_id)
    .order('created_at', { ascending: true })

  if (error) throw error
  return (data as user_row[] | null) ?? []

}

/**
 * @description bulk-presence check: given a discord_id list, return the subset already present as a
 *   claimed `users` row for this project. used by /users POST bulk to dedupe in ONE query (chunked
 *   internally) instead of N per-id SELECTs.
 *
 *   Chunked at 250 per IN clause: Supabase encodes `.in()` as a URL query param (`in.(v1,v2,...)`),
 *   and 250 × ~20-char snowflakes ≈ 5KB stays well under nginx's default per-buffer cap of 8KB
 *   (large_client_header_buffers). 500 was the original target but lab tests on a stock nginx
 *   default-config returned 414 silently before the request reached Node.
 *
 * @param {string}   project_id
 * @param {string[]} discord_ids
 * @returns {Promise<Set<string>>} - set of discord_ids that already have a claimed row
 */
export async function users_existing_discord_ids(

  project_id : string,
  discord_ids: string[],

): Promise<Set<string>> {

  if (discord_ids.length === 0) return new Set()

  const __chunk = 250
  const __found = new Set<string>()
  const sb      = get_supabase()

  for (let i = 0; i < discord_ids.length; i += __chunk) {
    const __slice = discord_ids.slice(i, i + __chunk)
    const { data, error } = await sb
      .from('users')
      .select('discord_id')
      .eq('project_id', project_id)
      .in('discord_id', __slice)
    if (error) throw error
    for (const r of (data ?? [])) {
      const __did = (r as { discord_id: string | null }).discord_id
      if (__did) __found.add(__did)
    }
  }

  return __found

}

/**
 * @description list users for a project (paginated, ordered by recency)
 * @param {string} project_id
 * @param {number} limit
 * @param {number} offset
 * @returns {Promise<user_row[]>}
 */
export async function users_by_project(

  project_id: string,
  limit     : number = 100,
  offset    : number = 0,
  search   ?: string | null,

): Promise<user_row[]> {

  // - PostgREST caps response at ~1000 rows per .range() call regardless of how wide the range is.       - \\
  // - search path: push ilike to DB across 4 indexed-ish columns so the filtered set fits inside one     - \\
  // - round-trip (search hits sit comfortably below the cap).                                             - \\
  // - full-fetch path (limit > 1000, used by /users no-limit endpoint + admin export): chunk the          - \\
  // - .range() into 1000-row windows so callers that need every row (4700+) actually get every row.       - \\
  // - small limit (≤ 1000) stays single round-trip — no extra latency for dashboard pagination.            - \\
  const __build_q = () => {
    let q = get_supabase()
      .from('users')
      .select('*')
      .eq('project_id', project_id)
      .order('last_seen_at', { ascending: false, nullsFirst: false })
      .order('id',           { ascending: true })   // - unique tiebreaker → stable .range() pagination (no dup/skip across chunks) - \\

    if (search && search.length >= 2) {
      // - escape `%` and `,` in user input so the .or() pattern stays parseable. ilike-injection: PostgREST - \\
      // - .or() splits on commas, so a stray `,` in the input would break the predicate. percent literal    - \\
      // - inside a pattern means "wildcard" — escape both before interpolating.                              - \\
      const __safe = search.replace(/[\\%_,()]/g, '\\$&')
      const __p    = `%${__safe}%`
      q = q.or(`discord_id.ilike.${__p},user_key.ilike.${__p},discord_username.ilike.${__p},key_note.ilike.${__p}`)
    }
    return q
  }

  const __chunk = 1000

  // - fast path: caller wants ≤ 1000 rows → one round-trip, same as before. - \\
  if (limit <= __chunk) {
    const { data, error } = await __build_q().range(offset, offset + limit - 1)
    if (error) throw error
    return (data as user_row[]) ?? []
  }

  // - chunked path: caller wants > 1000 → loop .range() windows. break early when a chunk returns       - \\
  // - fewer rows than requested (exhausted the table). 4700-user project = 5 sequential round-trips.    - \\
  const __out: user_row[] = []
  let __cursor = offset
  const __end  = offset + limit

  while (__cursor < __end) {
    const __take = Math.min(__chunk, __end - __cursor)
    const { data, error } = await __build_q().range(__cursor, __cursor + __take - 1)
    if (error) throw error
    const __rows = (data as user_row[]) ?? []
    __out.push(...__rows)
    if (__rows.length < __take) break
    __cursor += __take
  }

  return __out

}

// - explicit slim column list. drops sensitive fields (fingerprint, banned_ip_hash, last_login_ip_hash, - \\
// - pending_reset_old_hwid, unban_token) and bot-redundant fields (discord_username, discord_avatar,    - \\
// - reward_id, reward_click_id). saves ~40% bytes/row vs select('*'). matches user_row_slim type.        - \\
const __slim_cols = [
  'id', 'project_id', 'script_id', 'user_key', 'discord_id',
  'status', 'total_executions', 'total_resets', 'roblox_uids',
  'ban_reason', 'ban_until', 'last_reset',
  'key_expire', 'key_note', 'note',
  'last_seen_at', 'last_executor', 'last_place_id',
  'created_at', 'updated_at',
].join(',')

/**
 * @description bot-facing slim variant of users_by_project. drops sensitive/redundant columns at
 *   the DB layer so payloads stay tight + Redis cache size stays small. used by the bot /users
 *   endpoint (`handle_users_get_list`). admin export keeps using the full variant — it needs
 *   `fingerprint` for the JSON export contract.
 *
 *   xref: when adding a column to users table, decide whether bot needs it. if yes, add to
 *   __slim_cols above AND keep it out of user_row_slim's Omit list in users.models.ts.
 *
 * @param {string} project_id
 * @param {number} limit
 * @param {number} offset
 * @param {string | null} [search]
 * @returns {Promise<user_row_slim[]>}
 */
export async function users_by_project_slim(

  project_id: string,
  limit     : number = 100,
  offset    : number = 0,
  search   ?: string | null,

): Promise<user_row_slim[]> {

  // - same chunked .range() shape as users_by_project, but with explicit column list. search domain - \\
  // - is narrower (no discord_username — not selected, and the slim DB column list wouldn't match it - \\
  // - anyway). bot doesn't search by username — uses Discord mention `<@id>` for display.            - \\
  const __build_q = () => {
    let q = get_supabase()
      .from('users')
      .select(__slim_cols)
      .eq('project_id', project_id)
      .order('last_seen_at', { ascending: false, nullsFirst: false })
      .order('id',           { ascending: true })   // - unique tiebreaker → stable .range() pagination (no dup/skip across chunks) - \\

    if (search && search.length >= 2) {
      const __safe = search.replace(/[\\%_,()]/g, '\\$&')
      const __p    = `%${__safe}%`
      q = q.or(`discord_id.ilike.${__p},user_key.ilike.${__p},key_note.ilike.${__p}`)
    }
    return q
  }

  const __chunk = 1000

  // - fast path: caller wants ≤ 1000 rows → one round-trip. - \\
  if (limit <= __chunk) {
    const { data, error } = await __build_q().range(offset, offset + limit - 1)
    if (error) throw error
    return (data as unknown as user_row_slim[]) ?? []
  }

  // - chunked path: caller wants > 1000 → loop .range() per 1000 window. matches the full variant. - \\
  const __out: user_row_slim[] = []
  let __cursor = offset
  const __end  = offset + limit

  while (__cursor < __end) {
    const __take = Math.min(__chunk, __end - __cursor)
    const { data, error } = await __build_q().range(__cursor, __cursor + __take - 1)
    if (error) throw error
    const __rows = (data as unknown as user_row_slim[]) ?? []
    __out.push(...__rows)
    if (__rows.length < __take) break
    __cursor += __take
  }

  return __out

}

/**
 * @description count of users for a project (for dashboard headers)
 * @param {string} project_id
 * @returns {Promise<number>}
 */
export async function users_count_for_project(project_id: string): Promise<number> {

  const { count, error } = await get_supabase()
    .from('users')
    .select('id', { count: 'exact', head: true })
    .eq('project_id', project_id)

  if (error) throw error
  return count ?? 0

}

/**
 * @description count distinct claimed keys of one script that ran since a cutoff. head-only count over
 *   the partial index on (script_id, last_seen_at), so no rows travel and no activity scan happens.
 *   one user row is one key, which is the unit the owner reasons about.
 * @param {string} script_id
 * @param {number} since_unix_s - inclusive lower bound on last_seen_at (unix seconds).
 * @returns {Promise<number>}
 */
export async function users_count_active_since_by_script(
  script_id   : string,
  since_unix_s: number,
): Promise<number> {

  const { count, error } = await get_supabase()
    .from('users')
    .select('id', { count: 'exact', head: true })
    .eq('script_id', script_id)
    .gte('last_seen_at', since_unix_s)

  if (error) throw error
  return count ?? 0

}

// - the identity columns the Active Accounts table shows. narrow on purpose: no fingerprint, no ip - \\
// - hash, no key, no unban token — none of that belongs on an analytics surface.                    - \\
const __profile_cols = 'id, discord_id, discord_username, discord_avatar, status'

export interface user_profile_row {
  id              : string
  discord_id      : string | null
  discord_username: string | null
  discord_avatar  : string | null
  status          : user_status
}

/**
 * @description resolve the display identity for a set of claimed keys in one read. used to put a name
 *   and avatar on live sessions, which only carry a user_id. returns [] for an empty id list.
 * @param {string[]} ids - user row ids; deduplicated by the caller.
 * @returns {Promise<user_profile_row[]>}
 */
export async function users_profiles_by_ids(ids: string[]): Promise<user_profile_row[]> {

  if (ids.length === 0) return []

  const { data, error } = await get_supabase()
    .from('users')
    .select(__profile_cols)
    .in('id', ids)

  if (error) throw error
  return (data as unknown as user_profile_row[] | null) ?? []

}

/**
 * @description count claimed users across every project owned by an account. used to gate the
 *   per-plan active-keys cap. `users` is project-scoped, so we resolve the account's project ids
 *   first, then count. returns 0 when the account owns no projects.
 * @param {string} owner_id
 * @returns {Promise<number>}
 */
export async function users_count_by_owner(owner_id: string): Promise<number> {

  const { data: projects, error: proj_err } = await get_supabase()
    .from('projects')
    .select('id')
    .eq('owner_id', owner_id)

  if (proj_err) throw proj_err

  const project_ids = (projects ?? []).map((p) => p.id as string)
  if (project_ids.length === 0) return 0

  const { count, error } = await get_supabase()
    .from('users')
    .select('id', { count: 'exact', head: true })
    .in('project_id', project_ids)

  if (error) throw error
  return count ?? 0

}

/**
 * @description aggregate user counts across multiple projects, split by ban status,
 *   plus a "yesterday" snapshot (count of rows created before today's local midnight)
 *   so the dashboard can show day-over-day deltas without keeping daily snapshots.
 * @param {string[]} project_ids
 * @returns {Promise<{ active: number; banned: number; active_yesterday: number; banned_yesterday: number }>}
 */
export async function users_count_by_status_in_projects(
  project_ids: string[],
): Promise<{ active: number; banned: number; active_yesterday: number; banned_yesterday: number }> {

  if (project_ids.length === 0) {
    return { active: 0, banned: 0, active_yesterday: 0, banned_yesterday: 0 }
  }

  const sb = get_supabase()

  // - today's local midnight in ISO; rows with created_at < this existed "yesterday" - \\
  const __midnight    = new Date()
  __midnight.setHours(0, 0, 0, 0)
  const __midnight_iso = __midnight.toISOString()

  const [
    { count: __banned,           error: __err_b  },
    { count: __active,           error: __err_a  },
    { count: __banned_yesterday, error: __err_by },
    { count: __active_yesterday, error: __err_ay },
  ] = await Promise.all([
    sb.from('users').select('id', { count: 'exact', head: true }).in('project_id', project_ids).eq ('status', 'banned'),
    sb.from('users').select('id', { count: 'exact', head: true }).in('project_id', project_ids).neq('status', 'banned'),
    sb.from('users').select('id', { count: 'exact', head: true }).in('project_id', project_ids).eq ('status', 'banned').lt('created_at', __midnight_iso),
    sb.from('users').select('id', { count: 'exact', head: true }).in('project_id', project_ids).neq('status', 'banned').lt('created_at', __midnight_iso),
  ])

  if (__err_a)  throw __err_a
  if (__err_b)  throw __err_b
  if (__err_ay) throw __err_ay
  if (__err_by) throw __err_by

  return {
    active          : __active           ?? 0,
    banned          : __banned           ?? 0,
    active_yesterday: __active_yesterday ?? 0,
    banned_yesterday: __banned_yesterday ?? 0,
  }

}

// !!! WRITES !!! \\

/**
 * @description redeem — create a users row immediately when a Discord user redeems a key.
 *   status is 'no_hwid'; fingerprint is null. HWID is bound on the user's first script execution.
 *   caller is responsible for deleting the unused_keys row after this returns.
 * @param {object} input
 * @returns {Promise<user_row>}
 */
export async function user_redeem_key(input: {

  project_id      : string
  script_id       : string
  user_key        : string
  discord_id      : string
  discord_username?: string | null
  discord_avatar  ?: string | null
  key_note        ?: string | null
  key_expire      ?: number | null

}): Promise<user_row> {

  const { data, error } = await get_supabase()
    .from('users')
    .insert({
      project_id      : input.project_id,
      script_id       : input.script_id,
      user_key        : input.user_key,
      fingerprint     : null,
      discord_id      : input.discord_id,
      discord_username: input.discord_username  ?? null,
      discord_avatar  : input.discord_avatar    ?? null,
      status          : 'no_hwid' satisfies user_status,
      total_executions: 0,
      total_resets    : 0,
      key_note        : input.key_note          ?? null,
      key_expire      : input.key_expire        ?? null,
    })
    .select()
    .single()

  if (error) throw error
  __invalidate_project(input.project_id)
  return data as user_row

}

/**
 * @description redeem in bulk — pre-whitelist many (user_key, discord_id) pairs in a single insert.
 *   used by the project Import tab when an uploaded JSON contains entries with a `discord_id`.
 *   every row lands as `status='no_hwid'` with a null fingerprint; HWID binds on first execution
 *   exactly like the single-redeem path.
 *
 *   IMPLEMENTATION NOTE: previously used `.upsert({ onConflict: 'project_id,discord_id' })`, but
 *   PostgREST translates that to `ON CONFLICT (project_id, discord_id) DO NOTHING` with no WHERE
 *   predicate. Postgres rejects this with 42P10 because BOTH unique indexes covering those columns
 *   are PARTIAL (migration 053: legacy_uniq has `WHERE reward_id IS NULL`, reward_uniq has
 *   `WHERE reward_id IS NOT NULL`) — partial-index inference requires the conflict_target to spell
 *   out the predicate. supabase-js can't supply one, so every bulk import threw a generic error.
 *   the fix is migration 089's `users_redeem_batch_safe(jsonb)` RPC, which writes
 *   `ON CONFLICT (project_id, discord_id) WHERE discord_id IS NOT NULL AND reward_id IS NULL`
 *   directly. concurrent dupes still drop silently → returned set is shorter than input → callers
 *   compare and report race-lost rows.
 *
 * @param {object[]} inputs
 * @returns {Promise<user_row[]>}
 */
export async function users_redeem_batch(inputs: {

  project_id      : string
  script_id       : string
  user_key        : string
  discord_id      : string
  discord_username?: string | null
  discord_avatar  ?: string | null
  key_note        ?: string | null
  key_expire      ?: number | null

}[]): Promise<user_row[]> {

  if (inputs.length === 0) return []

  // - shape matches the function's jsonb_array_elements destructuring in migration 089. - \\
  const __rows = inputs.map(i => ({
    project_id      : i.project_id,
    script_id       : i.script_id,
    user_key        : i.user_key,
    discord_id      : i.discord_id,
    discord_username: i.discord_username ?? null,
    discord_avatar  : i.discord_avatar   ?? null,
    status          : 'no_hwid' satisfies user_status,
    key_note        : i.key_note   ?? null,
    key_expire      : i.key_expire ?? null,
  }))

  const { data, error } = await get_supabase()
    .rpc('users_redeem_batch_safe', { rows: __rows })

  if (error) throw error
  // - batch can span multiple projects; invalidate each unique project_id once. - \\
  const __project_ids = new Set(inputs.map(i => i.project_id))
  for (const pid of __project_ids) __invalidate_project(pid)
  return (data as user_row[] | null) ?? []

}

/**
 * @description SLIM mint a fresh user row from a completed /r/<slug> rewards flow. status
 *   starts as 'no_hwid' so the loader binds the device on first execution — same lifecycle
 *   as a redeem-issued key. discord_id is optional (only populated when the reward gates
 *   with require_dc_oauth2). reward_id + reward_click_id link the row back to the issuing
 *   flow.
 *
 *   SLIM SEMANTICS (round 5): this DAL intentionally does NOT populate the wider whitelist
 *   columns (`fingerprint`, `hwid`, `roblox_uids`, `last_executor`, `last_place_id`,
 *   `last_login_ip_hash`, `ban_*`). reward-issued rows live in the same `users` table as
 *   whitelist keys, but are short-lived (purged 7 days post key_expire via reward-users-
 *   purge pg_cron, migration 064). bytes-per-row stays ~300 B vs ~1.27 KB for full
 *   whitelist rows.
 *
 *   Pairs with reward-users-purge cron — bounded growth even at scale (100K visitors/day
 *   keeps ~640K reward rows steady-state ≈ 190 MB).
 * @param {object} input
 * @returns {Promise<user_row>}
 */
export async function user_create_from_reward(input: {

  project_id     : string
  script_id      : string
  user_key       : string
  reward_id      : string
  reward_click_id : string
  key_expire    ?: number | null
  key_note      ?: string | null
  discord_id    ?: string | null
  discord_username?: string | null
  discord_avatar  ?: string | null
  // - optional · pass the click's visitor_id so the visitor-keyed users_active cache can be    - \\
  // - invalidated alongside the discord-keyed one. without this, anon (require_dc_oauth2=false)  - \\
  // - flows would see stale empty arrays on /my-keys for up to 60s after issuance.                - \\
  visitor_id     ?: string | null

}): Promise<user_row> {

  const { data, error } = await get_supabase()
    .from('users')
    .insert({
      project_id      : input.project_id,
      script_id       : input.script_id,
      user_key        : input.user_key,
      fingerprint     : null,
      discord_id      : input.discord_id       ?? null,
      discord_username: input.discord_username ?? null,
      discord_avatar  : input.discord_avatar   ?? null,
      status          : 'no_hwid' satisfies user_status,
      total_executions: 0,
      total_resets    : 0,
      key_expire      : input.key_expire ?? null,
      key_note        : input.key_note   ?? null,
      reward_id       : input.reward_id,
      reward_click_id : input.reward_click_id,
    })
    .select()
    .single()

  if (error) throw error
  // - new key issued = active set changed; invalidate so next /start cap check + /my-keys read    - \\
  // - sees fresh count. caller passes both identities when available — invalidate clears BOTH the - \\
  // - discord-keyed AND visitor-keyed cache views (each represents a stale snapshot of "is this    - \\
  // - identity already in the active set?").                                                       - \\
  await users_active_cache_invalidate(input.reward_id, {
    discord_id: input.discord_id ?? null,
    visitor_id: input.visitor_id ?? null,
  })
  __invalidate_project(input.project_id)
  return data as user_row

}

/**
 * @description list active users rows for a reward, scoped to a single identity (Discord ID OR
 *   reward_click.visitor_id). returns rows whose key_expire is still in the future. used by
 *   /api/v3/r/<slug>/my-keys to show the visitor their key history, and by handle_finish's
 *   stacking lookup to find an existing key to extend.
 * @param {object} input
 * @param {string} input.reward_id
 * @param {string} [input.discord_id]      - lookup by users.discord_id (Discord-gated rewards)
 * @param {string} [input.visitor_id]      - lookup by reward_clicks.visitor_id (anonymous flow)
 * @returns {Promise<user_row[]>}
 */
export async function users_active_for_reward(input: {

  reward_id  : string
  discord_id?: string | null
  visitor_id?: string | null

}): Promise<user_row[]> {

  const ident = { discord_id: input.discord_id, visitor_id: input.visitor_id }

  // - Redis cache first: cached array still respects key_expire at read time (filtered below).   - \\
  // - 60s TTL means a row that naturally expires mid-window may still appear "active" briefly —  - \\
  // - we re-filter against key_expire at READ time to handle that gracefully.                     - \\
  const cached = await users_active_cache_get(input.reward_id, ident)
  if (cached) {
    const __now_s = Math.floor(Date.now() / 1000)
    return (cached as user_row[]).filter(r => r.key_expire == null || r.key_expire > __now_s)
  }

  const sb     = get_supabase()
  const now_s  = Math.floor(Date.now() / 1000)

  // - Discord-gated path: simple WHERE on users.discord_id + reward_id. - \\
  if (input.discord_id) {
    const { data, error } = await sb
      .from('users')
      .select('*')
      .eq('reward_id',  input.reward_id)
      .eq('discord_id', input.discord_id)
      .or(`key_expire.is.null,key_expire.gt.${now_s}`)
      .order('created_at', { ascending: false })
    if (error) throw error
    const rows = (data as user_row[]) ?? []
    await users_active_cache_seed(input.reward_id, ident, rows)
    return rows
  }

  // - Anonymous path: visitor_id lives on reward_clicks, not users. join via reward_click_id.   - \\
  // - supabase-js can't express this cleanly; do a two-step lookup.                              - \\
  if (input.visitor_id) {
    const { data: click_ids, error: c_err } = await sb
      .from('reward_clicks')
      .select('id')
      .eq('reward_id',  input.reward_id)
      .eq('visitor_id', input.visitor_id)
    if (c_err) throw c_err
    const ids = (click_ids ?? []).map(r => (r as { id: string }).id)
    if (ids.length === 0) {
      await users_active_cache_seed(input.reward_id, ident, [])
      return []
    }

    const { data, error } = await sb
      .from('users')
      .select('*')
      .eq('reward_id', input.reward_id)
      .in('reward_click_id', ids)
      .or(`key_expire.is.null,key_expire.gt.${now_s}`)
      .order('created_at', { ascending: false })
    if (error) throw error
    const rows = (data as user_row[]) ?? []
    await users_active_cache_seed(input.reward_id, ident, rows)
    return rows
  }

  return []

}

/**
 * @description rotate an existing user's key — replace user_key + reset key_expire to a fresh
 *   `duration_seconds` from now. used by the reward "Get New Key" path when allow_extend would
 *   otherwise stack: the visitor wants a brand-new key value, not more time on the old one. the
 *   row's id / fingerprint / total_executions stay (preserves history); only the credential and
 *   expiry rotate.
 * @param {string} user_id
 * @param {string} new_user_key       fresh key value to write
 * @param {number} duration_seconds   key lifetime from now (seconds)
 * @param {string} reward_click_id    the click that triggered this renewal
 * @returns {Promise<user_row | null>}
 */
export async function user_renew_for_reward(
  user_id        : string,
  new_user_key   : string,
  duration_seconds: number,
  reward_click_id: string,
): Promise<user_row | null> {

  const now_s      = Math.floor(Date.now() / 1000)
  const new_expire = now_s + Math.max(0, duration_seconds)

  const { data, error } = await get_supabase()
    .from('users')
    .update({
      user_key       : new_user_key,
      key_expire     : new_expire,
      reward_click_id,
      // - clear HWID bind on rotation: new key = new HWID handshake. status flips back to 'no_hwid'. - \\
      fingerprint    : null,
      status         : 'no_hwid' satisfies user_status,
    })
    .eq('id', user_id)
    .select()
    .maybeSingle()
  if (error) throw error
  const row = (data as user_row | null) ?? null
  // - key_expire bumped + key rotated = active set changed. invalidate by discord_id (visitor_id - \\
  // - keyed cache expires at 60s TTL naturally).                                                   - \\
  if (row?.reward_id) {
    await users_active_cache_invalidate(row.reward_id, { discord_id: row.discord_id ?? null })
  }
  if (row?.project_id) __invalidate_project(row.project_id)
  // - user_key is a macro-feed field and this writer rotates it without going through               - \\
  // - __invalidate_user, so bust the per-user macro cache too (else webhooks read the old key ≤TTL). - \\
  if (row?.id) void users_macro_cache_invalidate(row.id).catch(() => {})
  return row

}

/**
 * @description extend an existing user's key_expire by `add_seconds`, clamped so the resulting
 *   remaining lifetime never exceeds `max_total_seconds` (when provided). matches the reward
 *   stacking semantics: `r.reward_duration_s` is the per-claim increment, `r.max_hours_ceiling`
 *   is the lifetime cap. example — max=12h, current remaining=11h, add=5h → final=12h (only 1h
 *   actually added, not 5h).
 * @param {string} user_id
 * @param {number} add_seconds        seconds to add on top of current key_expire (or now if expired)
 * @param {number} [max_total_seconds] optional lifetime cap measured from now; 0 / undefined = no cap
 * @returns {Promise<user_row | null>}
 */
export async function user_extend_expire(
  user_id          : string,
  add_seconds      : number,
  max_total_seconds?: number,
  // - optional · same rationale as user_create_from_reward's visitor_id: lets the caller pass the - \\
  // - originating reward_clicks.visitor_id so the visitor-keyed cache view is invalidated too.     - \\
  visitor_id      ?: string | null,
): Promise<user_row | null> {

  const now_s = Math.floor(Date.now() / 1000)
  const row   = await user_by_id(user_id)
  if (!row) return null

  // - if already expired, restart from now; if still valid, stack on top. - \\
  const base         = row.key_expire && row.key_expire > now_s ? row.key_expire : now_s
  let   new_expire   = base + add_seconds

  // - clamp to max lifetime when configured (>0). max_total_seconds is measured from NOW —     - \\
  // - "max 12h remaining at any moment", not "max 12h total over the key's lifetime".          - \\
  if (max_total_seconds && max_total_seconds > 0) {
    const ceiling_expire = now_s + max_total_seconds
    if (new_expire > ceiling_expire) new_expire = ceiling_expire
  }

  // - guard against accidental shrinkage: never let the new expire be SHORTER than the current. - \\
  // - happens if base > ceiling already (e.g. cap was lowered after a long extend).              - \\
  if (row.key_expire && new_expire < row.key_expire) new_expire = row.key_expire

  const { data, error } = await get_supabase()
    .from('users')
    .update({ key_expire: new_expire })
    .eq('id', user_id)
    .select()
    .maybeSingle()
  if (error) throw error
  const updated = (data as user_row | null) ?? null
  // - extending key_expire doesn't add a row, but a cached array might list this user with the    - \\
  // - OLD expire — next cap check could misjudge. invalidate to force a fresh read. clears BOTH    - \\
  // - the discord-keyed AND visitor-keyed cache views when both identities are known.               - \\
  if (updated?.reward_id) {
    await users_active_cache_invalidate(updated.reward_id, {
      discord_id: updated.discord_id ?? null,
      visitor_id: visitor_id        ?? null,
    })
  }
  if (updated?.project_id) __invalidate_project(updated.project_id)
  return updated

}

/**
 * @description first claim — promote an unclaimed key into the users table.
 *   inserts a new users row with the bound HWID and key meta from the unused_keys row.
 *   caller is responsible for deleting the unused_keys row after this returns.
 * @param {object} input
 * @returns {Promise<user_row>}
 */
export async function user_claim_key(input: {

  project_id      : string
  script_id       : string
  user_key        : string
  fingerprint     : string                // - HWID hash, non-null for active claim - \\
  discord_id     ?: string | null
  discord_username?: string | null
  discord_avatar  ?: string | null
  key_note        ?: string | null
  key_expire      ?: number | null
  last_executor   ?: string | null
  last_place_id   ?: string | null
  last_login_ip   ?: string | null         // - already hashed by caller - \\

}): Promise<user_row> {

  const __now_s = Math.floor(Date.now() / 1000)

  const { data, error } = await get_supabase()
    .from('users')
    .insert({
      project_id        : input.project_id,
      script_id         : input.script_id,
      user_key          : input.user_key,
      fingerprint       : input.fingerprint,
      discord_id        : input.discord_id        ?? null,
      discord_username  : input.discord_username  ?? null,
      discord_avatar    : input.discord_avatar    ?? null,
      status            : 'active' satisfies user_status,
      total_executions  : 0,
      total_resets      : 0,
      key_note          : input.key_note          ?? null,
      key_expire        : input.key_expire        ?? null,
      last_seen_at      : __now_s,
      last_executor     : input.last_executor     ?? null,
      last_place_id     : input.last_place_id     ?? null,
      last_login_ip_hash: input.last_login_ip     ?? null,
    })
    .select()
    .single()

  if (error) throw error
  __invalidate_project(input.project_id)
  return data as user_row

}

/**
 * @description atomic increment of total_executions; updates last_seen_at + updated_at via RPC.
 *   non-fatal: swallows errors so logging never blocks auth.
 * @param {string} user_id
 * @returns {Promise<void>}
 */
export async function user_increment_exec(user_id: string): Promise<void> {

  const { error } = await get_supabase().rpc('user_increment_total_executions', { p_user_id: user_id })
  if (error) console.log('[ - USERS DAL - ] user_increment_exec failed:', error.message, '| uid:', user_id)

}

/**
 * @description atomic +1 on users.total_sessions. backs the LGS_TotalSessions loader macro.
 *   non-fatal: swallows errors so a counter write never blocks auth_init.
 * @param {string} user_id
 * @returns {Promise<void>}
 */
export async function user_increment_total_sessions(user_id: string): Promise<void> {

  const { error } = await get_supabase().rpc('user_increment_total_sessions', { p_user_id: user_id })
  if (error) console.log('[ - USERS DAL - ] user_increment_total_sessions failed:', error.message, '| uid:', user_id)

}

/**
 * @description stash the just-cleared HWID hash on the user row so /v9/init can fire the
 *   deferred HWID-reset alert webhook at the next rebind. pass null to clear (post-fire). non-fatal:
 *   swallows errors so a stash failure never blocks the reset endpoint's response.
 * @param {string} user_id
 * @param {string | null} old_hwid - cleared fingerprint hash, or null to wipe the pending flag
 * @returns {Promise<void>}
 */
export async function user_set_pending_reset_log(user_id: string, old_hwid: string | null): Promise<void> {

  const { error } = await get_supabase()
    .from('users')
    .update({ pending_reset_old_hwid: old_hwid })
    .eq('id', user_id)
  if (error) console.log('[ - USERS DAL - ] user_set_pending_reset_log failed:', error.message, '| uid:', user_id)

  // - pending_reset_old_hwid is in the macro feed AND drives the deferred-reset webhook fire/clear   - \\
  // - decision. it's NOT covered by __invalidate_user, so bust the macro cache here (covers both set  - \\
  // - and clear, since user_clear_pending_reset_log delegates to this fn). rare (per-reset) → cheap.  - \\
  // - without this, a stale cached non-null flag would re-fire the reset alert for up to the TTL.      - \\
  void users_macro_cache_invalidate(user_id).catch(() => {})

}

/**
 * @description shorthand for user_set_pending_reset_log(uid, null). called by /v9/init after the
 *   deferred alert fires, so a flaky Discord edge doesn't cause re-fires on every subsequent exec.
 * @param {string} user_id
 * @returns {Promise<void>}
 */
export async function user_clear_pending_reset_log(user_id: string): Promise<void> {

  return user_set_pending_reset_log(user_id, null)

}

/**
 * @description stamp last_executor + last_place_id on the users row (and last_seen_at as a tagalong
 *   in case user_increment_exec is skipped). nulls in `patch` are ignored — we only ever set, never
 *   wipe a previously-known value.
 * @param {string} user_id
 * @param {{ executor?: string | null, place_id?: string | null }} patch
 * @returns {Promise<void>}
 */
export async function user_set_last_exec(

  user_id: string,
  patch  : { executor?: string | null; place_id?: string | null },

): Promise<void> {

  const __update: Record<string, unknown> = {
    last_seen_at: Math.floor(Date.now() / 1000),
  }
  if (typeof patch.executor === 'string' && patch.executor.length > 0) __update.last_executor = patch.executor
  if (typeof patch.place_id === 'string' && patch.place_id.length > 0) __update.last_place_id = patch.place_id

  // - if we have nothing but last_seen_at, the increment_exec RPC already covers it - \\
  if (Object.keys(__update).length === 1) return

  const { error } = await get_supabase()
    .from('users')
    .update(__update)
    .eq('id', user_id)

  if (error) console.log('[ - USERS DAL - ] user_set_last_exec failed:', error.message, '| uid:', user_id)

}

/**
 * @description append a Roblox UserId to the user's lifetime roblox_uids registry if not already
 *   present. survives sessions / activity retention so total_roblox_accounts stays correct after
 *   purges. uses an RPC (user_track_roblox_uid) for atomic NOT-EXISTS-then-append semantics —
 *   doing it client-side as read-then-write would race when two /start calls land concurrently.
 *   non-fatal: swallows errors so it can never block auth.
 * @param {string} user_id
 * @param {string} uid - roblox player UserId as a string
 * @returns {Promise<void>}
 */
export async function user_track_roblox_uid(user_id: string, uid: string): Promise<void> {

  if (!uid) return

  const { error } = await get_supabase().rpc('user_track_roblox_uid', {
    p_user_id: user_id,
    p_uid    : uid,
  })
  if (error) console.log('[ - USERS DAL - ] user_track_roblox_uid failed:', error.message, '| uid:', user_id)

}

/**
 * @description cap-aware atomic check-AND-register of a Roblox UserId (closes the rbx_account_limit
 *   TOCTOU). the RPC row-locks the user, appends the uid only when not already present AND under the
 *   cap, and returns the resulting count — or -1 when rejected (over cap, uid not already registered).
 *   p_limit <= 0 means unlimited (always registers). on RPC error returns 0 (fail-open: never blocks
 *   auth on a DB hiccup).
 * @param {string} user_id
 * @param {string} uid   - roblox player UserId as a string
 * @param {number} limit - rbx_account_limit (0/negative = unlimited)
 * @returns {Promise<number>} resulting uid count, or -1 if rejected for exceeding the cap
 */
export async function user_try_track_roblox_uid(user_id: string, uid: string, limit: number): Promise<number> {

  if (!uid) return 0

  const { data, error } = await get_supabase().rpc('user_try_track_roblox_uid', {
    p_user_id: user_id,
    p_uid    : uid,
    p_limit  : limit,
  })
  if (error) {
    console.log('[ - USERS DAL - ] user_try_track_roblox_uid failed:', error.message, '| uid:', user_id)
    return 0
  }
  return typeof data === 'number' ? data : 0

}

/**
 * @description bind / refresh HWID. when fingerprint=null → status='reset' + last_reset stamped.
 * @param {string} user_id
 * @param {string | null} fingerprint
 * @returns {Promise<void>}
 */
export async function user_set_fingerprint(

  user_id    : string,
  fingerprint: string | null,

): Promise<void> {

  const __now_s = Math.floor(Date.now() / 1000)
  const __status: user_status = fingerprint ? 'active' : 'reset'

  const { error } = await get_supabase()
    .from('users')
    .update({
      fingerprint,
      status     : __status,
      last_reset : fingerprint ? null : __now_s,
    })
    .eq('id', user_id)

  if (error) throw error

  // - bump total_resets on the reset path. atomic RPC so two concurrent resets can't race the     - \\
  // - counter (read-modify-write would). non-fatal: if the increment fails, the reset itself is    - \\
  // - still applied above — only the displayed count would lag.                                      - \\
  if (!fingerprint) {
    const { error: __inc_err } = await get_supabase().rpc('user_increment_total_resets', { p_user_id: user_id })
    if (__inc_err) console.log('[ - USERS DAL - ] user_increment_total_resets failed:', __inc_err.message, '| uid:', user_id)
  }

  // - fingerprint + status changed (no_hwid → active OR active → reset). HUGE for the list view, - \\
  // - which shows the badge derived from status. invalidate per-project so /v9/init's first-time  - \\
  // - HWID bind shows up immediately in the dashboard.                                              - \\
  __invalidate_user(user_id)

}

/**
 * @description reset a dedicated fixture fingerprint only while its complete identity still matches.
 * @param {object} input - immutable fixture identity
 * @returns {Promise<void>}
 */
export async function user_reset_fingerprint_scoped(input: {
  user_id   : string
  project_id: string
  script_id : string
  user_key  : string
}): Promise<void> {

  const __now_s = Math.floor(Date.now() / 1000)
  const { data, error } = await get_supabase()
    .from('users')
    .update({ fingerprint: null, status: 'reset', last_reset: __now_s })
    .eq('id',         input.user_id)
    .eq('project_id', input.project_id)
    .eq('script_id',  input.script_id)
    .eq('user_key',   input.user_key)
    .neq('status', 'banned')
    .select('id')
    .single()

  if (error || !data) throw error ?? new Error('scoped fingerprint reset did not match the fixture')

  const { error: __increment_error } = await get_supabase()
    .rpc('user_increment_total_resets', { p_user_id: input.user_id })
  if (__increment_error) {
    console.log('[ - USERS DAL - ] user_increment_total_resets failed:', __increment_error.message, '| uid:', input.user_id)
  }

  await Promise.all([
    proj_users_cache_invalidate_project(input.project_id),
    proj_users_cache_invalidate_user(input.user_id),
    users_macro_cache_invalidate(input.user_id),
  ])

}

/**
 * @description set status (no_hwid | active | reset | banned)
 * @param {string} user_id
 * @param {user_status} status
 * @returns {Promise<void>}
 */
export async function user_set_status(

  user_id: string,
  status : user_status,

): Promise<void> {

  const { error } = await get_supabase()
    .from('users')
    .update({ status })
    .eq('id', user_id)

  if (error) throw error
  __invalidate_user(user_id)

}

/**
 * @description ban a user with reason + optional unban_token + IP hash.
 * @param {object} input
 * @returns {Promise<void>}
 */
export async function user_ban(input: {

  user_id        : string
  ban_reason    ?: string | null
  ban_until     ?: number | null         // - unix seconds; null = permanent - \\
  unban_token   ?: string | null
  banned_ip_hash?: string | null

}): Promise<void> {

  const { error } = await get_supabase()
    .from('users')
    .update({
      status        : 'banned' satisfies user_status,
      ban_reason    : input.ban_reason     ?? null,
      ban_until     : input.ban_until      ?? null,
      unban_token   : input.unban_token    ?? null,
      banned_ip_hash: input.banned_ip_hash ?? null,
    })
    .eq('id', input.user_id)

  if (error) throw error
  __invalidate_user(input.user_id)

}

/**
 * @description clear ban — restores user to 'active' (or 'no_hwid' if fingerprint null)
 * @param {string} user_id
 * @returns {Promise<void>}
 */
export async function user_unban(user_id: string): Promise<void> {

  const { data: row } = await get_supabase()
    .from('users')
    .select('fingerprint')
    .eq('id', user_id)
    .maybeSingle()

  const __status: user_status = (row?.fingerprint as string | null) ? 'active' : 'no_hwid'

  const { error } = await get_supabase()
    .from('users')
    .update({
      status        : __status,
      ban_reason    : null,
      ban_until     : null,
      unban_token   : null,
      banned_ip_hash: null,
    })
    .eq('id', user_id)

  if (error) throw error
  __invalidate_user(user_id)

}

/**
 * @description hard delete a users row by id. used by dashboard "Delete user" action.
 *   ban_until / status='banned' is the soft-delete equivalent — this physically removes the row.
 * @param {string} user_id
 * @returns {Promise<void>}
 */
export async function user_delete(user_id: string): Promise<void> {

  const sb = get_supabase()

  // - fetch project_id BEFORE delete so we can invalidate the per-project list cache after the - \\
  // - row is gone. cheap indexed lookup. swallow lookup errors — the delete still happens.     - \\
  let __project_id: string | null = null
  try {
    const { data } = await sb.from('users').select('project_id').eq('id', user_id).maybeSingle<{ project_id: string }>()
    __project_id = data?.project_id ?? null
  } catch { /* fall through; cache will TTL out */ }

  const { error } = await sb.from('users').delete().eq('id', user_id)
  if (error) throw error

  if (__project_id) __invalidate_project(__project_id)

}

/**
 * @description Atomically expires every project-scoped session before deleting one claimed user.
 * @param {string} user_id Exact claimed user identity.
 * @param {string} project_id Exact tenant identity.
 * @returns {Promise<{ deleted: boolean; expired_count: number; session_ids: string[] }>} Deletion and fenced-session result.
 */
export async function user_delete_with_session_expiry(

  user_id   : string,
  project_id: string,

): Promise<{ deleted: boolean; expired_count: number; session_ids: string[] }> {

  const { data, error } = await get_supabase().rpc('user_delete_with_session_expiry', {
    p_user_id   : user_id,
    p_project_id: project_id,
  })
  if (error) throw error

  const row = Array.isArray(data) && data.length === 1
    ? data[0] as { deleted?: unknown; expired_count?: unknown; session_ids?: unknown }
    : null
  const parsed_count = typeof row?.expired_count === 'string' && /^\d+$/.test(row.expired_count)
    ? Number(row.expired_count)
    : row?.expired_count
  const raw_session_ids = row?.session_ids
  const session_ids = Array.isArray(raw_session_ids)
    && raw_session_ids.every(session_id => typeof session_id === 'string' && session_id.length > 0)
    ? raw_session_ids as string[]
    : null
  if (!row
      || typeof row.deleted !== 'boolean'
      || typeof parsed_count !== 'number'
      || !Number.isSafeInteger(parsed_count)
      || parsed_count < 0
      || !session_ids
      || session_ids.length !== parsed_count
      || new Set(session_ids).size !== session_ids.length) {
    throw new Error('user deletion fence returned an invalid result')
  }

  // - The Redis cache can renew a throttled heartbeat without PG; clear every fence target after commit. - \\
  await Promise.all(session_ids.map(session_id => session_cache_invalidate(session_id)))

  if (row.deleted) {
    __invalidate_user(user_id)
    __invalidate_project(project_id)
  }
  return { deleted: row.deleted, expired_count: parsed_count, session_ids }

}

/**
 * @description read the cached Discord profile (username + avatar URL) for a discord_id, looking
 *   across every project. returns the first row found — we only need it to compare against the live
 *   Discord API response so the v3 detail modal can decide whether the DB cache is stale.
 * @param {string} discord_id
 * @returns {Promise<{ discord_username: string | null; discord_avatar: string | null } | null>}
 *   null when no users row references this discord_id anywhere.
 */
export async function user_discord_cache_by_id(

  discord_id: string,

): Promise<{ discord_username: string | null; discord_avatar: string | null } | null> {

  const { data, error } = await get_supabase()
    .from('users')
    .select('discord_username, discord_avatar')
    .eq('discord_id', discord_id)
    .limit(1)
    .maybeSingle()

  if (error) throw error
  if (!data)  return null
  return {
    discord_username: (data as { discord_username?: string | null }).discord_username ?? null,
    discord_avatar  : (data as { discord_avatar?:   string | null }).discord_avatar   ?? null,
  }

}

/**
 * @description batch variant of user_discord_cache_by_id — read cached Discord profile (username +
 *   avatar URL) for many discord_ids in one round-trip. used by the v3 Discord batch proxy as a
 *   secondary cache layer below the in-memory LRU: after server restart the LRU is empty, so this
 *   pulls from the DB instead of re-hitting Discord for every snowflake. cross-project; a discord_id
 *   may exist in multiple users rows (one per project) — first non-null pair wins.
 * @param {string[]} discord_ids
 * @returns {Promise<Map<string, { discord_username: string | null; discord_avatar: string | null }>>}
 *   only includes ids that have a row; absence from the map means "not in DB".
 */
export async function users_discord_profiles_by_ids(

  discord_ids: string[],

): Promise<Map<string, { discord_username: string | null; discord_avatar: string | null }>> {

  if (discord_ids.length === 0) return new Map()

  const { data, error } = await get_supabase()
    .from('users')
    .select('discord_id, discord_username, discord_avatar')
    .in('discord_id', discord_ids)

  if (error) throw error
  if (!data)  return new Map()

  const __map = new Map<string, { discord_username: string | null; discord_avatar: string | null }>()
  for (const row of data as { discord_id: string | null; discord_username: string | null; discord_avatar: string | null }[]) {
    if (!row.discord_id) continue
    // - dedupe across projects: keep the first row that has BOTH columns populated, since a partial - \\
    // - cached entry (e.g. username set but avatar null) is less useful for the proxy response.    - \\
    const __existing = __map.get(row.discord_id)
    if (__existing && __existing.discord_username && __existing.discord_avatar) continue
    __map.set(row.discord_id, {
      discord_username: row.discord_username,
      discord_avatar  : row.discord_avatar,
    })
  }
  return __map

}

/**
 * @description refresh the cached Discord profile on every users row matching this discord_id.
 *   called by the v3 Discord proxy after a live API response shows the cached username/avatar drifted.
 *   intentionally NOT project-scoped — a Discord user's profile is the same everywhere, so all rows
 *   referencing them should reconcile in one shot.
 * @param {string} discord_id
 * @param {{ discord_username: string | null; discord_avatar: string | null }} patch
 * @returns {Promise<number>} rows touched (0 when no users reference this discord_id yet)
 */
export async function users_update_discord_profile(

  discord_id: string,
  patch     : { discord_username: string | null; discord_avatar: string | null },

): Promise<number> {

  const { data, error } = await get_supabase()
    .from('users')
    .update({
      discord_username: patch.discord_username,
      discord_avatar  : patch.discord_avatar,
    })
    .eq('discord_id', discord_id)
    .select('id')

  if (error) throw error
  const __rows = (data as { id: string }[] | null) ?? []
  // - discord_username/discord_avatar are macro-feed fields, but this writer is cross-project (keyed - \\
  // - by discord_id) and NOT routed through __invalidate_user. bust the per-user macro cache for each - \\
  // - touched row so the JIT Discord write-back lands on the next read — otherwise a null-username    - \\
  // - feed stays cached for the TTL and re-triggers resolve_or_fetch_discord_profile every exec.       - \\
  for (const r of __rows) void users_macro_cache_invalidate(r.id).catch(() => {})
  return __rows.length

}

/**
 * @description update the admin-editable note field on a users row.
 * @param {string} user_id
 * @param {string | null} note
 * @returns {Promise<void>}
 */
export async function user_update_note(

  user_id: string,
  note   : string | null,

): Promise<void> {

  const { error } = await get_supabase()
    .from('users')
    .update({ note })
    .eq('id', user_id)

  if (error) throw error
  __invalidate_user(user_id)

}

/**
 * @description set the absolute key_expire (unix seconds) on a single users row. pass null to make the
 *   key permanent. used by the dashboard's per-user "Change Expire Time" control.
 * @param {string} user_id
 * @param {number | null} key_expire - unix seconds, or null for permanent
 * @returns {Promise<void>}
 */
export async function user_update_expire(

  user_id   : string,
  key_expire: number | null,

): Promise<void> {

  const { error } = await get_supabase()
    .from('users')
    .update({ key_expire })
    .eq('id', user_id)

  if (error) throw error
  __invalidate_user(user_id)

}

/**
 * @description bulk extend key_expire by N days on every claimed user with a non-permanent expiry in a project.
 *   if key was already expired, anchors extension to NOW so users get a fresh window.
 * @param {string} project_id
 * @param {number} days
 * @returns {Promise<number>} rows updated
 */
export async function users_extend_expiry_by_project(

  project_id: string,
  days      : number,

): Promise<number> {

  // - single set-based UPDATE via RPC (migration 099) — replaces the old 1-SELECT + N-UPDATE loop.   - \\
  // - greatest(key_expire, now) reproduces the per-row "anchor to now if expired" logic; only        - \\
  // - non-permanent keys (key_expire IS NOT NULL) are touched. returns the row count.                 - \\
  const { data, error } = await get_supabase().rpc('users_extend_expiry_by_project', {
    p_project_id: project_id,
    p_days      : days,
  })
  if (error) throw error

  const __updated = typeof data === 'number' ? data : 0

  // - bulk mutation → invalidate ONCE per project, not per row. - \\
  if (__updated > 0) __invalidate_project(project_id)
  return __updated

}

/**
 * @description freeze a set of claimed keys: pause remaining time (snapshot into frozen_remaining_s)
 *   and mark them blocked (status maps to 'frozen' at auth). scoped by project_id inside the RPC so a
 *   cross-tenant id never matches. only rows not already frozen are affected.
 * @param {string}   project_id
 * @param {string[]} user_ids
 * @returns {Promise<number>} rows frozen
 */
export async function users_freeze(project_id: string, user_ids: string[]): Promise<number> {

  if (user_ids.length === 0) return 0

  const { data, error } = await get_supabase().rpc('users_freeze_batch', {
    p_ids       : user_ids,
    p_project_id: project_id,
  })
  if (error) throw error

  const __updated = typeof data === 'number' ? data : 0
  if (__updated > 0) __invalidate_project(project_id)
  return __updated

}

/**
 * @description freeze EVERY claimed key in a project (project-wide). backs the Manage Users modal's
 *   "Freeze All" action. same per-row snapshot semantics as users_freeze.
 * @param {string} project_id
 * @returns {Promise<number>} rows frozen
 */
export async function users_freeze_all(project_id: string): Promise<number> {

  const { data, error } = await get_supabase().rpc('users_freeze_all_by_project', {
    p_project_id: project_id,
  })
  if (error) throw error

  const __updated = typeof data === 'number' ? data : 0
  if (__updated > 0) __invalidate_project(project_id)
  return __updated

}

/**
 * @description unfreeze EVERY frozen key in a project (project-wide). same re-anchor semantics as
 *   users_unfreeze.
 * @param {string} project_id
 * @returns {Promise<number>} rows unfrozen
 */
export async function users_unfreeze_all(project_id: string): Promise<number> {

  const { data, error } = await get_supabase().rpc('users_unfreeze_all_by_project', {
    p_project_id: project_id,
  })
  if (error) throw error

  const __updated = typeof data === 'number' ? data : 0
  if (__updated > 0) __invalidate_project(project_id)
  return __updated

}

/**
 * @description unfreeze a set of claimed keys: re-anchor key_expire = now + frozen_remaining_s so the
 *   countdown resumes where it stopped, then clear the freeze flags. permanent keys stay permanent.
 *   scoped by project_id inside the RPC. only rows currently frozen are affected.
 * @param {string}   project_id
 * @param {string[]} user_ids
 * @returns {Promise<number>} rows unfrozen
 */
export async function users_unfreeze(project_id: string, user_ids: string[]): Promise<number> {

  if (user_ids.length === 0) return 0

  const { data, error } = await get_supabase().rpc('users_unfreeze_batch', {
    p_ids       : user_ids,
    p_project_id: project_id,
  })
  if (error) throw error

  const __updated = typeof data === 'number' ? data : 0
  if (__updated > 0) __invalidate_project(project_id)
  return __updated

}
