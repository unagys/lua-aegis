import { get_redis } from '@core/cache/redis'

// - GET /api/v3/rewards/:uuid cache. one key per account_uuid holds the slow-moving overview:       - \\
// - projects list + reward items (rewards + checkpoints, N+1 collapsed) + historical 30-day rollup.  - \\
// -                                                                                                    - \\
// - Intentionally EXCLUDED from cache · re-fetched fresh every request:                                - \\
// -   1. postback_token  — sensitive (Lootlabs S2S secret)                                              - \\
// -   2. today's live clicks blend — minute-fresh data; would be stale w/ 60s TTL                       - \\
// -                                                                                                    - \\
// - Pattern matches core/cache/projects_users_cache.ts + account_details_cache.ts.                     - \\

const __TTL_REWARDS_OVERVIEW = 60                            // - 60s default - \\

const __key = (owner_id: string) => `rewards:overview:${owner_id}`

/**
 * @description fetch the cached rewards overview (without postback_token or today's clicks).
 * @param owner_id - account uuid
 * @returns cached unknown payload (caller asserts shape) or null on miss / redis down
 */
export async function rewards_overview_cache_get(owner_id: string): Promise<unknown | null> {

  const redis = get_redis()
  if (!redis) return null

  try {

    const raw = await redis.get(__key(owner_id))
    return raw ? JSON.parse(raw) : null

  } catch {

    return null

  }

}

/**
 * @description seed the cache with the static portion of the rewards overview. caller is responsible
 *   for stripping postback_token + today's clicks before passing in.
 * @param owner_id - account uuid
 * @param payload  - { account_no_secret, projects, reward_items, historical_rollup }
 * @param ttl_s    - optional TTL override; default 60s
 * @returns void · errors swallowed silently
 */
export async function rewards_overview_cache_seed(owner_id: string, payload: unknown, ttl_s = __TTL_REWARDS_OVERVIEW): Promise<void> {

  const redis = get_redis()
  if (!redis) return

  try {

    await redis.set(__key(owner_id), JSON.stringify(payload), 'EX', ttl_s)

  } catch {

    // - swallow - \\

  }

}

/**
 * @description invalidate the cached overview for an owner. wire into reward create/update/delete +
 *   checkpoint create/update/delete + project create/delete write paths when stale-after-write becomes
 *   user-visible. v1 relies on 60s TTL only.
 * @param owner_id - account uuid
 * @returns void · errors swallowed silently
 */
export async function rewards_overview_cache_invalidate(owner_id: string): Promise<void> {

  const redis = get_redis()
  if (!redis) return

  try {

    await redis.del(__key(owner_id))

  } catch {

    // - swallow - \\

  }

}
