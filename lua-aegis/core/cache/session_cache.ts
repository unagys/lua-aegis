import { randomUUID as random_uuid } from 'node:crypto'
import { get_redis }                 from '@core/cache/redis'
import type { session_row }          from '@/models/db'

// - redis owns the heartbeat hot lease; postgres keeps a longer recovery lease. - \\

const __row_key                  = (id: string) => `sess:row:${id}`
const __checkpoint_key           = (id: string) => `sess:checkpoint:${id}`
const __revoked_key              = (id: string) => `sess:revoked:${id}`
const __pg_checkpoint_headroom_s = 300
const __checkpoint_lock_ttl_s    = 30
const __revocation_fence_ttl_s   = 900

type session_cache_row = session_row & { __pg_expires_at?: number }

export type session_cache_lookup_result =
  | { status: 'hit'; row: session_row }
  | { status: 'expired' }
  | { status: 'miss' }
  | { status: 'unavailable' }

export type session_cache_refresh_result =
  | { status: 'updated'; expires_at: number }
  | { status: 'checkpoint'; expires_at: number; checkpoint_token: string }
  | { status: 'expired' }
  | { status: 'missing' }
  | { status: 'unavailable' }

/**
 * @description report whether Redis owns routine session renewal for this process.
 * @returns {boolean}
 */
export function session_redis_hot_path_enabled(): boolean {

  const __value = process.env.SESSION_REDIS_HOT_PATH?.trim().toLowerCase()
  return __value === 'on' || __value === '1' || __value === 'true'

}

function __public_row(row: session_cache_row): session_row {

  const __row: session_cache_row = { ...row }
  delete __row.__pg_expires_at
  return __row

}

/**
 * @description seed the session-row cache after an authoritative read or session start.
 * @param {session_row} row
 * @returns {Promise<void>}
 */
export async function session_cache_seed(row: session_row): Promise<void> {

  const redis = get_redis()
  if (!redis) return
  if (!Number.isSafeInteger(row.expires_at) || row.expires_at <= 0) return

  try {
    const __key    = __row_key(row.session_id)
    const __stored: session_cache_row = { ...row, __pg_expires_at: row.expires_at }
    const __val    = JSON.stringify(__stored)
    await redis.eval(
      `if redis.call('EXISTS', KEYS[2]) == 1 then return 0 end
       redis.call('SET', KEYS[1], ARGV[1])
       redis.call('EXPIREAT', KEYS[1], ARGV[2])
       return 1`,
      2,
      __key,
      __revoked_key(row.session_id),
      __val,
      String(row.expires_at),
    )
  } catch (e) {
    console.log('[ - SESS_CACHE - ] seed failed', (e as Error).message)
  }

}

/**
 * @description inspect one cached session without collapsing an expired authoritative record into a miss.
 * @param {string} session_id
 * @returns {Promise<session_cache_lookup_result>}
 */
export async function session_cache_lookup(session_id: string): Promise<session_cache_lookup_result> {

  const redis = get_redis()
  if (!redis) return { status: 'unavailable' }

  try {
    const [__raw, __revoked] = await redis.mget(
      __row_key(session_id),
      __revoked_key(session_id),
    )
    if (__revoked) return { status: 'expired' }
    if (!__raw) return { status: 'miss' }

    const __stored = JSON.parse(__raw) as session_cache_row
    if (__stored.session_id !== session_id
        || !Number.isSafeInteger(__stored.expires_at)
        || __stored.expires_at <= 0) {
      return { status: 'unavailable' }
    }

    const __now = Math.floor(Date.now() / 1000)
    if (__stored.expires_at <= __now) return { status: 'expired' }
    return { status: 'hit', row: __public_row(__stored) }
  } catch (e) {
    console.log('[ - SESS_CACHE - ] get failed', (e as Error).message)
    return { status: 'unavailable' }
  }

}

/**
 * @description atomically extend the Redis hot lease and claim a PostgreSQL checkpoint when due.
 * @param {string} session_id exact session identity
 * @param {number} extend_s client-visible lease extension in seconds
 * @returns {Promise<session_cache_refresh_result>}
 */
export async function session_cache_refresh_expiry(

  session_id: string,
  extend_s  : number,

): Promise<session_cache_refresh_result> {

  if (!Number.isSafeInteger(extend_s) || extend_s <= 0) return { status: 'unavailable' }

  const redis = get_redis()
  if (!redis) return { status: 'unavailable' }

  const __now              = Math.floor(Date.now() / 1000)
  const __expires_at       = __now + extend_s
  const __checkpoint_token = random_uuid()

  try {
    const __raw = await redis.eval(
      `if redis.call('EXISTS', KEYS[3]) == 1 then return {-1, 0} end
       local raw = redis.call('GET', KEYS[1])
       if not raw then return {0, 0} end
       local row = cjson.decode(raw)
       local now = tonumber(ARGV[1])
       local expires_at = tonumber(ARGV[2])
       local row_expires_at = tonumber(row.expires_at)
       if not row_expires_at or row_expires_at <= now then return {-1, 0} end
       if row.started ~= true then return {-1, 0} end
       local pg_expires_at = tonumber(row.__pg_expires_at) or row_expires_at
       row.expires_at = expires_at
       local encoded = cjson.encode(row)
       local stored = redis.call('SET', KEYS[1], encoded, 'XX')
       if not stored then return {0, 0} end
       local storage_expires_at = math.max(expires_at, pg_expires_at)
       redis.call('EXPIREAT', KEYS[1], storage_expires_at)
       if pg_expires_at - now > tonumber(ARGV[4]) then return {1, expires_at} end
       local claimed = redis.call('SET', KEYS[2], ARGV[3], 'NX', 'EX', ARGV[5])
       if claimed then return {2, expires_at} end
       return {1, expires_at}`,
      3,
      __row_key(session_id),
      __checkpoint_key(session_id),
      __revoked_key(session_id),
      String(__now),
      String(__expires_at),
      __checkpoint_token,
      String(__pg_checkpoint_headroom_s),
      String(__checkpoint_lock_ttl_s),
    ) as [number, number]

    const __code   = Number(__raw?.[0])
    const __expiry = Number(__raw?.[1])
    if (__code === -1) return { status: 'expired' }
    if (__code === 0) return { status: 'missing' }
    if (!Number.isSafeInteger(__expiry) || __expiry <= __now) return { status: 'unavailable' }
    if (__code === 2) {
      return { status: 'checkpoint', expires_at: __expiry, checkpoint_token: __checkpoint_token }
    }
    if (__code === 1) return { status: 'updated', expires_at: __expiry }
    return { status: 'unavailable' }
  } catch (e) {
    console.log('[ - SESS_CACHE - ] refresh failed', (e as Error).message)
    return { status: 'unavailable' }
  }

}

/**
 * @description commit or release one claimed PostgreSQL checkpoint without recreating a cache row.
 * @param {string} session_id exact session identity
 * @param {string} checkpoint_token checkpoint ownership token
 * @param {number | null} pg_expires_at durable expiry, or null to release after a failed write
 * @returns {Promise<boolean>}
 */
export async function session_cache_finish_checkpoint(

  session_id      : string,
  checkpoint_token: string,
  pg_expires_at   : number | null,

): Promise<boolean> {

  const redis = get_redis()
  if (!redis) return false

  try {
    if (pg_expires_at == null) {
      const __released = await redis.eval(
        `if redis.call('GET', KEYS[1]) ~= ARGV[1] then return 0 end
         redis.call('DEL', KEYS[1])
         return 1`,
        1,
        __checkpoint_key(session_id),
        checkpoint_token,
      )
      return __released === 1
    }

    if (!Number.isSafeInteger(pg_expires_at) || pg_expires_at <= 0) return false
    const __committed = await redis.eval(
      `if redis.call('GET', KEYS[2]) ~= ARGV[1] then return 0 end
       if redis.call('EXISTS', KEYS[3]) == 1 then
         redis.call('DEL', KEYS[2])
         return 0
       end
       local raw = redis.call('GET', KEYS[1])
       if not raw then
         redis.call('DEL', KEYS[2])
         return 0
       end
       local row = cjson.decode(raw)
       row.__pg_expires_at = tonumber(ARGV[2])
       local encoded = cjson.encode(row)
       local stored = redis.call('SET', KEYS[1], encoded, 'XX')
       if not stored then
         redis.call('DEL', KEYS[2])
         return 0
       end
       local storage_expires_at = math.max(tonumber(row.expires_at), tonumber(ARGV[2]))
       redis.call('EXPIREAT', KEYS[1], storage_expires_at)
       redis.call('DEL', KEYS[2])
       return 1`,
      3,
      __row_key(session_id),
      __checkpoint_key(session_id),
      __revoked_key(session_id),
      checkpoint_token,
      String(pg_expires_at),
    )
    return __committed === 1
  } catch (e) {
    console.log('[ - SESS_CACHE - ] checkpoint failed', (e as Error).message)
    return false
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
      `if redis.call('EXISTS', KEYS[2]) == 1 then return 0 end
       local raw = redis.call('GET', KEYS[1])
       if not raw then return 0 end
       local row = cjson.decode(raw)
       row.expires_at = tonumber(ARGV[1])
       row.__pg_expires_at = tonumber(ARGV[1])
       local encoded = cjson.encode(row)
       local stored = redis.call('SET', KEYS[1], encoded, 'XX')
       if not stored then return 0 end
       redis.call('EXPIREAT', KEYS[1], ARGV[1])
       return 1`,
      2,
      __row_key(session_id),
      __revoked_key(session_id),
      String(expires_at),
    )
    return __result === 1 ? 'updated' : 'missing'
  } catch (e) {
    console.log('[ - SESS_CACHE - ] align failed', (e as Error).message)
    return 'unavailable'
  }

}

/**
 * @description fence a revoked session so an in-flight PostgreSQL read cannot seed it again.
 * @param {string} session_id exact session identity
 * @returns {Promise<void>}
 */
export async function session_cache_revoke(session_id: string): Promise<void> {

  const redis = get_redis()
  if (!redis) return

  await redis.eval(
    `redis.call('DEL', KEYS[1], KEYS[2])
     redis.call('SET', KEYS[3], '1', 'EX', ARGV[1])
     return 1`,
    3,
    __row_key(session_id),
    __checkpoint_key(session_id),
    __revoked_key(session_id),
    String(__revocation_fence_ttl_s),
  )

}

/**
 * @description invalidate the cached row and any in-flight checkpoint.
 * @param {string} session_id
 * @returns {Promise<void>}
 */
export async function session_cache_invalidate(session_id: string): Promise<void> {

  const redis = get_redis()
  if (!redis) return
  try {
    await redis.del(__row_key(session_id), __checkpoint_key(session_id))
  } catch { /* swallow */ }

}

/**
 * @description Invalidates a cached session and propagates Redis failures to security-critical callers.
 * @param {string} session_id Exact session identity.
 * @returns {Promise<void>}
 */
export async function session_cache_invalidate_strict(session_id: string): Promise<void> {

  const redis = get_redis()
  if (!redis) return
  await redis.del(__row_key(session_id), __checkpoint_key(session_id))

}
