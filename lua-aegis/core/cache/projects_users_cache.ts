import { get_redis }    from '@core/cache/redis'
import { single_flight } from '@core/cache/_single_flight'
import { get_supabase } from '@core/database/supabase'

// - per-project user list cache. two keys:                                                          - \\
// -   proj:users:project:v2:{project_uuid}  60s  per-project list (claimed users + unclaimed keys)  - \\
// -   proj:users:owner:{owner_id}           60s  cross-project merged dashboard view                  - \\
// -                                                                                                   - \\
// - mutation sites call proj_users_cache_invalidate(project_uuid, owner_id) to fan-out delete both.  - \\
// - single_flight() prevents stampedes; stale:{key} fallback at 600s keeps the dashboard responsive   - \\
// - during DB hiccups.                                                                                 - \\
// -                                                                                                   - \\
// - v2 namespace bump on the project key auto-invalidates old `proj:users:project:<uuid>` entries     - \\
// - after the user_row → user_row_slim trim. old entries would otherwise leak sensitive fields        - \\
// - (fingerprint, unban_token, etc.) until the 60s TTL elapsed. owner key shape didn't change.        - \\

const __TTL_PROJ_USERS = 60

const __key_project = (project_uuid: string) => `proj:users:project:v2:${project_uuid}`
const __key_owner   = (owner_id: string)     => `proj:users:owner:${owner_id}`

const __NS_PROJECT = 'proj:users:project:v2'   // - v2 alongside the key bump — metrics label aligned. - \\
const __NS_OWNER   = 'proj:users:owner'

// !!! PROJECT-SCOPED LIST !!! \\

/**
 * @description get-or-load the per-project user list. routes through single_flight so concurrent
 *   callers share one DB query; stale fallback at 600s.
 * @template T - the loaded payload type (an array of enriched user/key entries).
 * @param {string}           project_uuid
 * @param {() => Promise<T>} load - DB loader called only on cache miss
 * @returns {Promise<T>}
 */
export async function proj_users_project_get_or_load<T>(
  project_uuid: string,
  load        : () => Promise<T>,
): Promise<T> {
  return single_flight(__NS_PROJECT, __key_project(project_uuid), __TTL_PROJ_USERS, load)
}

// !!! OWNER-SCOPED MERGED VIEW (dashboard /me/projects/users) !!! \\

/**
 * @description low-level read of the owner-merged cache. used by the dashboard endpoint that
 *   composes ALL projects in one response. on miss, caller seeds via _seed below (legacy shape
 *   kept until the dashboard endpoint also moves to single_flight).
 * @param {string} owner_id
 * @returns {Promise<unknown[] | null>} cached payload or null on miss / redis down
 */
export async function proj_users_cache_get(owner_id: string): Promise<unknown[] | null> {

  const redis = get_redis()
  if (!redis) return null
  try {
    const raw = await redis.get(__key_owner(owner_id))
    return raw ? JSON.parse(raw) as unknown[] : null
  } catch {
    return null
  }

}

/**
 * @description seed the owner-merged cache. used by the dashboard composer.
 * @param {string}    owner_id
 * @param {unknown[]} rows
 * @param {number}   [ttl_s=60]
 * @returns {Promise<void>}
 */
export async function proj_users_cache_seed(
  owner_id: string,
  rows    : unknown[],
  ttl_s   : number = __TTL_PROJ_USERS,
): Promise<void> {

  const redis = get_redis()
  if (!redis) return
  try {
    await redis.set(__key_owner(owner_id), JSON.stringify(rows), 'EX', ttl_s)
  } catch { /* cache write best-effort */ }

}

// !!! INVALIDATION (called on every user mutation) !!! \\

/**
 * @description fan-out invalidate the per-project key + owner-merged dashboard view.
 *   call from every writer that mutates a `users` row (POST/PATCH/DELETE/ban/unban/reset-hwid/
 *   mass-whitelist/etc). fire-and-forget — never blocks the mutation response.
 *
 *   owner_id is always required (dashboard cross-project view).
 *   project_uuid is OPTIONAL: pass when the mutating site knows which project changed (granular
 *   invalidation, only that project's per-project key is wiped). omit for account-wide fan-out
 *   (project deletion, owner-level rewards changes) where iterating every project_uuid is
 *   unnecessary — those rely on the owner-key invalidation + per-project TTL (60s).
 *
 * @param {string}            owner_id     - the project's owner_id (account uuid)
 * @param {string | undefined} project_uuid - optional, the project whose user row changed
 * @returns {Promise<void>}
 */
export async function proj_users_cache_invalidate(
  owner_id    : string,
  project_uuid?: string,
): Promise<void> {

  const redis = get_redis()
  if (!redis) return
  try {
    const __ops: Promise<unknown>[] = [redis.del(__key_owner(owner_id))]
    if (project_uuid) __ops.push(redis.del(__key_project(project_uuid)))
    await Promise.all(__ops)
  } catch { /* swallow */ }

}

/**
 * @description DAL-friendly invalidator: knows ONLY project_uuid (no owner_id required).
 *   wipes the per-project key. owner-merged key is left to TTL (60s ceiling). this is the
 *   helper called from `core/database/dal/users.ts` writers — pattern-A invalidation that
 *   can't be forgotten by controllers.
 *
 * @param {string} project_uuid
 * @returns {Promise<void>}
 */
export async function proj_users_cache_invalidate_project(project_uuid: string): Promise<void> {

  const redis = get_redis()
  if (!redis) return
  try {
    await redis.del(__key_project(project_uuid))
  } catch { /* swallow */ }

}

/**
 * @description DAL-friendly invalidator: takes user_id only, resolves project_id with ONE
 *   indexed lookup, then wipes the per-project key. used by DAL writers that mutate by
 *   user_id without already knowing project context (e.g. user_set_fingerprint, user_ban).
 *
 *   cost: 1 extra Supabase round-trip per write. for hot paths this matters; for cold
 *   mutations (admin ban, dashboard edit) it's free at usage rates. ALWAYS fire-and-forget —
 *   never blocks the mutation.
 *
 * @param {string} user_id
 * @returns {Promise<void>}
 */
export async function proj_users_cache_invalidate_user(user_id: string): Promise<void> {

  const redis = get_redis()
  if (!redis) return
  try {
    const { data } = await get_supabase()
      .from('users')
      .select('project_id')
      .eq('id', user_id)
      .maybeSingle<{ project_id: string }>()
    if (data?.project_id) await redis.del(__key_project(data.project_id))
  } catch { /* swallow — safety net only */ }

}
