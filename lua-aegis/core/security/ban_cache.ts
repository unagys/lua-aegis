import { get_redis }             from '@core/cache/redis'
import * as accounts             from '@core/database/dal/accounts'
import { is_account_banned }     from './account_access'

// - shared cached-ban gate. closes the H-1 finding: cookie auth path (verify_cookie + middleware     - \\
// - silent refresh) previously trusted the JWT alone and never re-checked accounts.status, so a      - \\
// - banned account kept its dashboard session for the full 30-day refresh-token TTL.                  - \\
// -                                                                                                    - \\
// - layered storage:                                                                                    - \\
// -   1. Redis (60s TTL) — preferred. invalidated by admin ban/unban controllers so the new status    - \\
// -      takes effect immediately instead of waiting for the cache to expire.                          - \\
// -   2. Redis null → DB read every call. acceptable: dev / Redis outage. ban check is a fast PK       - \\
// -      lookup on accounts.id.                                                                         - \\
// -                                                                                                     - \\
// - fail-open on errors. a DB or Redis blip rejecting EVERY request is worse than briefly letting a    - \\
// - just-banned account through — they'll get caught on the next cache miss, and api_key_gate / DB    - \\
// - reads happen on every mutating action anyway.                                                       - \\

const __TTL_S = 60

/**
 * @description Redis key for the cached ban status of an account.
 * @param {string} account_id
 * @returns {string}
 */
function __key(account_id: string): string {
  return `ban:${account_id}`
}

/**
 * @description cached ban-status check. returns true when the account is suspended. Redis first
 *   (60s TTL), DB fallback on miss or when Redis is disabled. fail-open: any read error returns
 *   false so a transient infra blip doesn't lock everyone out.
 * @param {string} account_id
 * @returns {Promise<boolean>}
 */
export async function is_account_banned_cached(account_id: string): Promise<boolean> {

  const redis = get_redis()

  if (redis) {
    try {
      const cached = await redis.get(__key(account_id))
      if (cached === '1') return true
      if (cached === '0') return false
    } catch (e) {
      console.log('[ - BAN_CACHE - ] redis read failed:', (e as Error).message)
    }
  }

  let banned = false
  try {
    const acc = await accounts.account_by_id(account_id)
    banned = is_account_banned(acc?.status)
  } catch (e) {
    console.log('[ - BAN_CACHE - ] account lookup failed:', (e as Error).message, '| id:', account_id)
    return false
  }

  if (redis) {
    redis.set(__key(account_id), banned ? '1' : '0', 'EX', __TTL_S).catch((e) => {
      console.log('[ - BAN_CACHE - ] redis seed failed:', (e as Error).message)
    })
  }
  return banned

}

/**
 * @description drop the cached ban status so the next read hits DB. called by /v4/admin/accounts/<id>
 *   (un)ban so a freshly banned/unbanned account doesn't carry stale cache for up to 60s.
 * @param {string} account_id
 * @returns {Promise<void>}
 */
export async function invalidate_ban_cache(account_id: string): Promise<void> {

  const redis = get_redis()
  if (!redis) return
  try {
    await redis.del(__key(account_id))
  } catch (e) {
    console.log('[ - BAN_CACHE - ] redis del failed:', (e as Error).message)
  }

}
