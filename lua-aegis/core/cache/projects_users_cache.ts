import { get_redis } from '@core/cache/redis'

// - GET /api/v3/projects/users cache. one key per authenticated owner_id holds the full unsliced - \\
// - per-project entries array (claimed users + unclaimed keys merged + enriched). 60s TTL caps     - \\
// - staleness for dashboard polling; explicit invalidation skipped in v1 (TTL-only).                - \\
// -                                                                                                   - \\
// - Mirrors the pattern of core/cache/script_cache.ts + reward_cache.users_active_cache_*: full      - \\
// - array as JSON, graceful Redis-down fallback (returns null / no-op), errors swallowed.             - \\

const __TTL_PROJ_USERS = 60                                  // - 60s default - \\

const __key = (owner_id: string) => `proj:users:owner:${owner_id}`

/**
 * @description fetch the cached per-project entries array for an owner.
 * @param owner_id - account uuid (jwt sub)
 * @returns the cached payload (unknown[] of CachedProj-shaped objects) or null on miss / redis down
 */
export async function proj_users_cache_get(owner_id: string): Promise<unknown[] | null> {

  const redis = get_redis()
  if (!redis) return null

  try {

    const raw = await redis.get(__key(owner_id))
    return raw ? JSON.parse(raw) as unknown[] : null

  } catch {

    return null

  }

}

/**
 * @description seed the cache with the full per-project entries array. caller is responsible for
 *   building the unsliced shape; the cache stores exactly what's passed in.
 * @param owner_id - account uuid (jwt sub)
 * @param rows     - per-project array (each item: { uuid, proj_name, proj_desc, entries })
 * @param ttl_s    - optional TTL override; default 60s
 * @returns void · errors swallowed silently
 */
export async function proj_users_cache_seed(owner_id: string, rows: unknown[], ttl_s = __TTL_PROJ_USERS): Promise<void> {

  const redis = get_redis()
  if (!redis) return

  try {

    await redis.set(__key(owner_id), JSON.stringify(rows), 'EX', ttl_s)

  } catch {

    // - swallow · cache is best-effort - \\

  }

}

/**
 * @description invalidate the owner's cached list. wire into write-side DALs when stale-after-write
 *   becomes user-visible (e.g. mass-whitelist, mass-redeem). v1 relies on 60s TTL only.
 * @param owner_id - account uuid
 * @returns void · errors swallowed silently
 */
export async function proj_users_cache_invalidate(owner_id: string): Promise<void> {

  const redis = get_redis()
  if (!redis) return

  try {

    await redis.del(__key(owner_id))

  } catch {

    // - swallow - \\

  }

}
