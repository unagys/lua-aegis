import { get_redis }    from '@core/cache/redis'
import type { session_row } from '@/models/db'

// - redis holds full session snapshots for read-heavy heartbeat and websocket paths. postgres stays - \\
// - authoritative for lease renewal; a successful write only aligns a cache row that still exists.  - \\
// - cache misses and redis outages fall back to postgres, while revocation paths invalidate the row. - \\

const __ROW_KEY = (id: string) => `sess:row:${id}`

/**
 * @description seed the session-row cache. used by PG fallback paths to populate the cache for
 *   subsequent heartbeats, and at session_start to eagerly cache fresh sessions. ttl_s should
 *   roughly match the session's expires_at relative to now() — over-shoot is fine (next
 *   heartbeat refreshes), under-shoot causes premature eviction (PG fallback re-seeds).
 * @param {session_row} row
 * @param {number} ttl_s
 * @param {boolean} only_if_exists - when true, use Redis SET XX so a key already DEL'd by a
 *   force_expire / delete is NOT recreated. used by the heartbeat re-seed to avoid resurrecting a
 *   kicked session. leave false (default) for population paths where the key may not exist yet.
 * @returns {Promise<void>}
 */
export async function session_cache_seed(row: session_row, ttl_s: number, only_if_exists = false): Promise<void> {

  const redis = get_redis()
  if (!redis) return
  if (ttl_s <= 0) return
  try {
    const __key = __ROW_KEY(row.session_id)
    const __val = JSON.stringify(row)
    if (only_if_exists) await redis.set(__key, __val, 'EX', ttl_s, 'XX')
    else                await redis.set(__key, __val, 'EX', ttl_s)
  } catch (e) {
    console.log('[ - SESS_CACHE - ] seed failed', (e as Error).message)
  }

}

/**
 * @description read the cached session row. returns null if cache miss or Redis unavailable —
 *   callers MUST fall back to PG on null.
 * @param {string} session_id
 * @returns {Promise<session_row | null>}
 */
export async function session_cache_get(session_id: string): Promise<session_row | null> {

  const redis = get_redis()
  if (!redis) return null
  try {
    const raw = await redis.get(__ROW_KEY(session_id))
    if (!raw) return null
    return JSON.parse(raw) as session_row
  } catch (e) {
    console.log('[ - SESS_CACHE - ] get failed', (e as Error).message)
    return null
  }

}

/**
 * @description align an existing cached row to an authoritative expiry without recreating it.
 * @param {string} session_id exact session identity
 * @param {number} expires_at authoritative expiry in unix seconds
 * @param {number} server_now server time in unix seconds
 * @returns {Promise<'updated' | 'missing' | 'unavailable'>} cache-only alignment result
 */
export async function session_cache_align_expiry(

  session_id: string,
  expires_at: number,
  server_now: number,

): Promise<'updated' | 'missing' | 'unavailable'> {

  if (!Number.isSafeInteger(expires_at)
      || !Number.isSafeInteger(server_now)
      || server_now <= 0
      || expires_at <= server_now) {
    return 'unavailable'
  }

  const redis = get_redis()
  if (!redis) return 'unavailable'
  try {
    const __result = await redis.eval(
      `local raw = redis.call('GET', KEYS[1])
       if not raw then return 0 end
       local row = cjson.decode(raw)
       row.expires_at = tonumber(ARGV[1])
       local encoded = cjson.encode(row)
       local stored = redis.call('SET', KEYS[1], encoded, 'XX')
       if not stored then return 0 end
       redis.call('EXPIREAT', KEYS[1], ARGV[1])
       return 1`,
      1,
      __ROW_KEY(session_id),
      String(expires_at),
    )
    return __result === 1 ? 'updated' : 'missing'
  } catch (e) {
    console.log('[ - SESS_CACHE - ] align failed', (e as Error).message)
    return 'unavailable'
  }

}

/**
 * @description invalidate the cached row. used by session_force_expire / session_delete_by_id /
 *   any mutation that makes the cached row stale. safe to call when no entry exists.
 * @param {string} session_id
 * @returns {Promise<void>}
 */
export async function session_cache_invalidate(session_id: string): Promise<void> {

  const redis = get_redis()
  if (!redis) return
  try { await redis.del(__ROW_KEY(session_id)) } catch { /* swallow */ }

}

/**
 * @description Invalidates a cached session and propagates Redis failures to security-critical callers.
 * @param {string} session_id Exact session identity.
 * @returns {Promise<void>}
 */
export async function session_cache_invalidate_strict(session_id: string): Promise<void> {

  const redis = get_redis()
  if (!redis) return
  await redis.del(__ROW_KEY(session_id))

}
