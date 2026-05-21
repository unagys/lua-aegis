import { get_redis } from '@core/cache/redis'

// - GET /api/v3/accounts/:uuid/details cache. one TTL'd key per (account_uuid, mode) combination — - \\
// - the mode encodes which optional blocks (analytics + projects) are included.                      - \\
// -   full         · everything (analytics + projects + user counts)                                  - \\
// -   lite         · ?ignore=analytics — projects stay; no analytics + no user_counts                 - \\
// -   no-projects  · ?ignore=projects — analytics stays; projects array empty                          - \\
// -   minimal      · ?ignore=analytics,projects — account row only (used by /settings layout)          - \\
// - 60s TTL caps staleness for dashboard polling. each (mode, uuid) gets its own cache key so two       - \\
// - different ignore combinations never collide on the same payload.                                    - \\
// -                                                                                                      - \\
// - api_key_raw is NEVER cached · the controller re-mints it fresh on every request so a key rotation   - \\
// - is reflected immediately. cache holds account row + project_list + analytics + user_counts only.     - \\
// -                                                                                                      - \\
// - Mirrors core/cache/projects_users_cache.ts + script_cache.ts: JSON serialize, graceful Redis-down,   - \\
// - errors swallowed.                                                                                     - \\

const __TTL_ACCT_DETAILS = 60                                // - 60s default - \\

export type account_details_mode = 'full' | 'lite' | 'no-projects' | 'minimal'
type __mode = account_details_mode

const __ALL_MODES: readonly __mode[] = ['full', 'lite', 'no-projects', 'minimal']

const __key = (account_uuid: string, mode: __mode) => `acct:details:${mode}:${account_uuid}`

/**
 * @description fetch the cached account-details payload (without api_key_raw).
 * @param account_uuid - account uuid
 * @param mode         - 'full' (with analytics block) or 'lite' (?ignore=analytics)
 * @returns the cached unknown payload (caller asserts shape) or null on miss / redis down
 */
export async function account_details_cache_get(account_uuid: string, mode: __mode): Promise<unknown | null> {

  const redis = get_redis()
  if (!redis) return null

  try {

    const raw = await redis.get(__key(account_uuid, mode))
    return raw ? JSON.parse(raw) : null

  } catch {

    return null

  }

}

/**
 * @description seed the cache with an account-details payload. caller is responsible for stripping
 *   api_key_raw before passing in — the cache module does not do this for you.
 * @param account_uuid - account uuid
 * @param mode         - 'full' or 'lite'
 * @param payload      - the response-shaped object minus api_key_raw
 * @param ttl_s        - optional TTL override; default 60s
 * @returns void · errors swallowed silently
 */
export async function account_details_cache_seed(account_uuid: string, mode: __mode, payload: unknown, ttl_s = __TTL_ACCT_DETAILS): Promise<void> {

  const redis = get_redis()
  if (!redis) return

  try {

    await redis.set(__key(account_uuid, mode), JSON.stringify(payload), 'EX', ttl_s)

  } catch {

    // - swallow - \\

  }

}

/**
 * @description invalidate both modes for an account. wire into write-side hooks (project create /
 *   delete, script add / remove, key rotation, plan change) when stale-after-write becomes visible.
 *   v1 relies on 60s TTL only.
 * @param account_uuid - account uuid
 * @returns void · errors swallowed silently
 */
export async function account_details_cache_invalidate(account_uuid: string): Promise<void> {

  const redis = get_redis()
  if (!redis) return

  try {

    await Promise.all(__ALL_MODES.map(m => redis.del(__key(account_uuid, m))))

  } catch {

    // - swallow - \\

  }

}
