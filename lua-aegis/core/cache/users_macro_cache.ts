import { make_endpoint_cache } from '@core/cache/_simple_endpoint_cache'
import type { user_macro_feed } from '@/models/db'

// - per-user display/macro feed cache. key `users:macro:{user_id}`, 60s TTL.                        - \\
// -                                                                                                  - \\
// - "served from Redis until any users mutation OR 60s, whichever first": the DAL writers fire       - \\
// - users_macro_cache_invalidate via __invalidate_user (ban/unban/status/note/expire/fingerprint/    - \\
// - delete) + the two pending-reset writers, so a security/correctness-relevant change busts the     - \\
// - key instantly cross-node. the 60s TTL is the backstop for the high-frequency counter writes      - \\
// - (total_executions / total_sessions / last_executor) that intentionally skip invalidation — those - \\
// - fields are display/macro only, so ≤60s drift is acceptable.                                       - \\
// -                                                                                                    - \\
// - SAFETY: this caches ONLY user_macro_feed_by_id (display + webhook feed). it is NEVER used for an   - \\
// - auth / ban / expiry / ownership decision — those read the full row fresh via user_by_id.           - \\
// - Redis down → make_endpoint_cache get/seed/invalidate no-op → DAL falls back to a direct PG read.   - \\

const __TTL_USERS_MACRO = 60

const __cache = make_endpoint_cache('users:macro', __TTL_USERS_MACRO)

/**
 * @description read the cached macro feed for a user, or null on miss / Redis down.
 * @param {string} user_id
 * @returns {Promise<user_macro_feed | null>}
 */
export async function users_macro_cache_get(user_id: string): Promise<user_macro_feed | null> {

  return (await __cache.get(user_id)) as user_macro_feed | null

}

/**
 * @description seed the cache from a freshly-loaded row (keyed by row.id).
 * @param {user_macro_feed} row
 * @returns {Promise<void>}
 */
export async function users_macro_cache_seed(row: user_macro_feed): Promise<void> {

  await __cache.seed(row.id, row)

}

/**
 * @description DEL the cached macro feed for a user. fired by every users mutation that changes a
 *   field surfaced in the feed (via __invalidate_user + the pending-reset writers). pure DEL by id —
 *   no extra DB round-trip. fire-and-forget at call sites.
 * @param {string} user_id
 * @returns {Promise<void>}
 */
export async function users_macro_cache_invalidate(user_id: string): Promise<void> {

  await __cache.invalidate(user_id)

}
