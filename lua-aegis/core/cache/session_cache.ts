import { get_redis }    from '@core/cache/redis'
import type { session_row } from '@/models/db'

// - Redis-backed session row cache (P0.2 — heartbeat egress reduction).                          - \\
// -                                                                                                - \\
// - Pattern: cache the full session_row in Redis under `sess:row:<id>` (JSON). heartbeats hit      - \\
// - Redis EXPIRE on the same key (atomic TTL refresh). resilient: when Redis is unavailable, the    - \\
// - cache functions no-op and the PG path runs as before.                                            - \\
// -                                                                                                   - \\
// - Cache lifetime tied to session TTL: when key TTL expires in Redis, key auto-evicts → next         - \\
// - session_refresh falls back to PG. PG row + cache stay in sync via:                                 - \\
// -   - seed on PG fallback (lazy population)                                                            - \\
// -   - seed at session_start (eager population when binding stamped)                                    - \\
// -   - invalidate on session_force_expire / session_delete_by_id                                         - \\
// -   - re-seed on session_set_metadata / session_set_binding (mutations that change row state)            - \\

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
 * @description atomically refresh the cache row's embedded expiry and Redis TTL. keeping both values
 *   aligned prevents a live key from carrying an already-expired row that session_get must reject.
 * @param {string} session_id
 * @param {number} ttl_s
 * @param {number} expires_at - new authenticated lease expiry in Unix seconds
 * @returns {Promise<session_row | null>} refreshed row, or null on miss or Redis unavailability
 */
export async function session_cache_refresh_ttl(
  session_id: string,
  ttl_s     : number,
  expires_at: number,
): Promise<session_row | null> {

  const redis = get_redis()
  if (!redis) return null
  if (ttl_s <= 0 || expires_at <= 0) return null
  try {
    const __result = await redis.eval(
      `local raw = redis.call('GET', KEYS[1])
       if not raw then return nil end
       local row = cjson.decode(raw)
       row.expires_at = tonumber(ARGV[2])
       local encoded = cjson.encode(row)
       redis.call('SET', KEYS[1], encoded, 'EX', ARGV[1], 'XX')
       return encoded`,
      1,
      __ROW_KEY(session_id),
      String(ttl_s),
      String(expires_at),
    )
    if (typeof __result !== 'string') return null
    return JSON.parse(__result) as session_row
  } catch (e) {
    console.log('[ - SESS_CACHE - ] refresh failed', (e as Error).message)
    return null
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
