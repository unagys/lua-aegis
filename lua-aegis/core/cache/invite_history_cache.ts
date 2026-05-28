import { get_redis } from '@core/cache/redis'

// - GET /api/v3/accounts/:uuid/invite-history cache. one TTL'd key per account_uuid. 60s caps lag    - \\
// - between a successful redeem / sign-up push and seeing the entry in /settings/billing history.    - \\
// -                                                                                                    - \\
// - Wired into accounts DAL · account_push_invite_history calls invalidate after a successful write   - \\
// - so the next GET re-reads the accounts.invite_history jsonb column from postgres. Without this     - \\
// - the cache would serve a stale empty array for up to 60s, which is the "invite history ga muncul"  - \\
// - bug — the new entry IS in the DB, but the cache still has the pre-redeem snapshot.                 - \\
// -                                                                                                    - \\
// - Mirrors core/cache/account_details_cache.ts: JSON serialize, graceful Redis-down, errors swallowed. - \\

const __TTL_INVITE_HISTORY = 60                                  // - 60s default - \\

const __key = (account_uuid: string) => `accounts:invite_history:${account_uuid}`

/**
 * @description fetch the cached invite_history array for an account.
 * @param account_uuid - account uuid
 * @returns the cached array (caller asserts shape) or null on miss / redis down
 */
export async function invite_history_cache_get(account_uuid: string): Promise<unknown | null> {

  const redis = get_redis()
  if (!redis) return null

  try {

    const raw = await redis.get(__key(account_uuid))
    return raw ? JSON.parse(raw) : null

  } catch {

    return null

  }

}

/**
 * @description seed the cache with the invite_history array as read from accounts.invite_history.
 * @param account_uuid - account uuid
 * @param payload      - invite_history array
 * @param ttl_s        - optional TTL override; default 60s
 * @returns void · errors swallowed silently
 */
export async function invite_history_cache_seed(account_uuid: string, payload: unknown, ttl_s = __TTL_INVITE_HISTORY): Promise<void> {

  const redis = get_redis()
  if (!redis) return

  try {

    await redis.set(__key(account_uuid), JSON.stringify(payload), 'EX', ttl_s)

  } catch {

    // - swallow - \\

  }

}

/**
 * @description invalidate the cached invite_history for an account. called by the accounts DAL right
 *   after account_push_invite_history persists a new entry so the next GET re-reads from postgres.
 * @param account_uuid - account uuid
 * @returns void · errors swallowed silently
 */
export async function invite_history_cache_invalidate(account_uuid: string): Promise<void> {

  const redis = get_redis()
  if (!redis) return

  try {

    await redis.del(__key(account_uuid))

  } catch {

    // - swallow - \\

  }

}
