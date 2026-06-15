import { createHash }                         from 'node:crypto'
import { get_redis }                          from '@core/cache/redis'
import { check_rate_limit }                   from '@core/security/rateLimit'
import type { pet_server_record,
              pet_server_result }             from '@/controller/v1/pet_finder/v1.pet_finder.models'

// - Pet Finder store — Redis ONLY. holds the live per-server pet snapshots with a hard ~120s TTL so  - \\
// - dead/stale Roblox servers drop off on their own. NOTHING here touches Supabase: the whole point   - \\
// - is to keep thousands of sync/get requests off the database (egress). every fn is null-safe — when - \\
// - Redis is down the feature degrades to "no servers" instead of throwing.                            - \\
// -                                                                                                     - \\
// - layout (all keys prefixed pf:):                                                                      - \\
// -   pf:srv:<job_id>          string(JSON pet_server_record)   SET EX 120 — refreshed each sync          - \\
// -   pf:n:<game_id>:<hash>    zset (member=job_id, score=ms)   per-GAME index by pet NAME                 - \\
// -   pf:t:<game_id>:<hash>    zset (member=job_id, score=ms)   per-GAME index by pet TIER                 - \\
// -   pf:rl:<action>:<bucket>  counter (INCR+EX)                rate-limit                                 - \\
// - keyed by game_id (UniverseId) NOT place_id: one game has many place_ids, so per-place keys split a   - \\
// - single game into disjoint buckets and players never find each other. place_id stays on the record   - \\
// - only as the teleport target.                                                                          - \\
// - the name/tier index keys hash a NORMALIZED attribute → fixed length, no Redis-key injection, and   - \\
// - bounded keyspace even when a malicious payload sends junk pet names.                                  - \\

const __SRV_TTL_S       = 120
const __IDX_TTL_S       = 180                            // - index outlives a record so a refreshing server stays indexed - \\
const __IDX_WINDOW_MS   = __SRV_TTL_S * 1000             // - trim index entries older than the record TTL                 - \\
const __UNION_CAP       = 200                            // - max candidate servers pulled before sort+slice (bounds MGET) - \\

const __KEY_SRV = (job_id: string)                 => `pf:srv:${job_id}`
const __KEY_N   = (game_id: string, h: string)     => `pf:n:${game_id}:${h}`
const __KEY_T   = (game_id: string, h: string)     => `pf:t:${game_id}:${h}`

/**
 * @description normalize + hash a free-text attribute (pet name or tier) into a fixed 16-hex token
 *   used as the index key suffix. normalization (trim + lowercase) is applied identically on sync
 *   and get so the same display name always maps to the same bucket.
 * @param {string} value - raw pet name or tier
 * @returns {string} 16-char lowercase hex
 */
function __attr_hash(value: string): string {

  const __norm = value.trim().toLowerCase()
  return createHash('sha256').update(__norm).digest('hex').slice(0, 16)

}

/**
 * @description exported attribute hash — same normalization as the index keys. the realtime hub uses
 *   it to turn a subscriber's target names/tiers into the hash buckets it matches sync events against.
 * @param {string} value - raw pet name or tier
 * @returns {string} 16-char lowercase hex
 */
export function pf_attr_hash(value: string): string {

  return __attr_hash(value)

}

/**
 * @description compute the deduped name + tier hash sets for a record — exactly the buckets it gets
 *   indexed under on upsert. published on the `pf:rt` fanout event so subscriber nodes can match
 *   without recomputing or refetching.
 * @param {pet_server_record} rec
 * @returns {{ name_hashes: string[]; tier_hashes: string[] }}
 */
export function pf_record_hashes(rec: pet_server_record): { name_hashes: string[]; tier_hashes: string[] } {

  const __names = new Set<string>()
  const __tiers = new Set<string>()
  for (const __p of rec.pets) {
    __names.add(__attr_hash(__p.name))
    __tiers.add(__attr_hash(__p.tier))
  }
  return { name_hashes: Array.from(__names), tier_hashes: Array.from(__tiers) }

}

/**
 * @description fixed-window rate-limit (1 op per window) keyed in Redis (INCR + EX) so the limit is
 *   shared across all app nodes. falls back to the in-memory limiter when Redis is down. returns true
 *   when the request is allowed.
 * @param {string} action   - bucket namespace, e.g. 'sync' | 'get'
 * @param {string} bucket   - per-key or per-job discriminator
 * @param {number} window_s - window size in seconds
 * @param {number} max      - max requests allowed per window
 * @returns {Promise<boolean>}
 */
export async function pf_rate_ok(action: string, bucket: string, window_s: number, max: number): Promise<boolean> {

  const redis = get_redis()
  if (!redis) {
    return check_rate_limit(`pf:${action}:${bucket}`, window_s * 1000, max).allowed
  }

  try {
    const __key   = `pf:rl:${action}:${bucket}`
    const __count = await redis.incr(__key)
    if (__count === 1) await redis.expire(__key, window_s)
    return __count <= max
  } catch {
    return check_rate_limit(`pf:${action}:${bucket}`, window_s * 1000, max).allowed
  }

}

/**
 * @description upsert one server's snapshot + refresh its per-game (game_id) name/tier indexes. all
 *   writes go out in a single pipeline; index zsets are trimmed by score and re-EXPIREd each call so
 *   memory stays bounded. returns false when Redis is unavailable (caller treats as a soft failure).
 * @param {pet_server_record} rec - the server snapshot to store (updated_at_ms already stamped)
 * @returns {Promise<boolean>}
 */
export async function pf_sync_upsert(rec: pet_server_record): Promise<boolean> {

  const redis = get_redis()
  if (!redis) return false

  try {
    const __now    = rec.updated_at_ms
    const __cutoff = __now - __IDX_WINDOW_MS
    const __scope  = String(rec.game_id)
    const __names  = new Set(rec.pets.map(p => __attr_hash(p.name)))
    const __tiers  = new Set(rec.pets.map(p => __attr_hash(p.tier)))

    const __pipe = redis.pipeline()
    __pipe.set(__KEY_SRV(rec.job_id), JSON.stringify(rec), 'EX', __SRV_TTL_S)

    for (const __h of __names) {
      const __key = __KEY_N(__scope, __h)
      __pipe.zadd(__key, __now, rec.job_id)
      __pipe.zremrangebyscore(__key, '-inf', __cutoff)
      __pipe.expire(__key, __IDX_TTL_S)
    }
    for (const __h of __tiers) {
      const __key = __KEY_T(__scope, __h)
      __pipe.zadd(__key, __now, rec.job_id)
      __pipe.zremrangebyscore(__key, '-inf', __cutoff)
      __pipe.expire(__key, __IDX_TTL_S)
    }

    await __pipe.exec()
    return true
  } catch {
    return false
  }

}

/**
 * @description read the caller's own server record (by JobId) to derive the game_id we scope the
 *   query to. lets `get` stay same-game without the client sending game_id. null when the caller
 *   hasn't synced (record gone) or Redis is down.
 * @param {string} job_id - the caller's JobId (exclude_job)
 * @returns {Promise<number | null>}
 */
export async function pf_game_for_job(job_id: string): Promise<number | null> {

  const redis = get_redis()
  if (!redis) return null

  try {
    const __raw = await redis.get(__KEY_SRV(job_id))
    if (!__raw) return null
    const __rec = JSON.parse(__raw) as pet_server_record
    return typeof __rec.game_id === 'number' ? __rec.game_id : null
  } catch {
    return null
  }

}

/**
 * @description fetch ONE server's current snapshot as a result row (with computed `age`), or null
 *   when the record is gone / Redis is down. the realtime hub calls this when a sync event matches a
 *   subscriber, to build the `match` frame it pushes — never trusts the event for the payload.
 * @param {string} job_id
 * @returns {Promise<pet_server_result | null>}
 */
export async function pf_record_for_job(job_id: string): Promise<pet_server_result | null> {

  const redis = get_redis()
  if (!redis) return null

  try {
    const __raw = await redis.get(__KEY_SRV(job_id))
    if (!__raw) return null
    const __rec = JSON.parse(__raw) as pet_server_record
    return {
      job_id     : __rec.job_id,
      place_id   : __rec.place_id,
      players    : __rec.players,
      max_players: __rec.max_players,
      pets       : __rec.pets,
      age        : Math.max(0, Math.floor((Date.now() - __rec.updated_at_ms) / 1000)),
    }
  } catch {
    return null
  }

}

export interface pf_query_input {
  game_id    : number
  names      : string[]
  tiers      : string[]
  exclude_job: string | null
  max_age_s  : number
  max        : number
}

/**
 * @description find servers in the same GAME (game_id) that hold any of the named pets OR any of the
 *   named tiers, seen within max_age_s, excluding the caller. union the per-attribute indexes (freshest
 *   first), cap the candidate set, MGET the records, drop expired/cross-game rows, sort by players
 *   desc, and slice to max. returns [] on empty match or when Redis is down.
 * @param {pf_query_input} input
 * @returns {Promise<pet_server_result[]>}
 */
export async function pf_query(input: pf_query_input): Promise<pet_server_result[]> {

  const redis = get_redis()
  if (!redis) return []
  if (input.names.length === 0 && input.tiers.length === 0) return []

  try {
    const __now       = Date.now()
    const __min_score = __now - input.max_age_s * 1000
    const __scope     = String(input.game_id)

    const __idx_keys: string[] = []
    for (const __n of input.names) __idx_keys.push(__KEY_N(__scope, __attr_hash(__n)))
    for (const __t of input.tiers) __idx_keys.push(__KEY_T(__scope, __attr_hash(__t)))

    const __pipe = redis.pipeline()
    for (const __key of __idx_keys) __pipe.zrevrangebyscore(__key, '+inf', __min_score)
    const __res = await __pipe.exec()

    // - dedupe candidate JobIds, drop the caller, stop at the union cap (results are freshest-first). - \\
    const __seen = new Set<string>()
    for (const __entry of __res ?? []) {
      const [__err, __val] = __entry
      if (__err || !Array.isArray(__val)) continue
      for (const __jid of __val as string[]) {
        if (__jid === input.exclude_job) continue
        __seen.add(__jid)
        if (__seen.size >= __UNION_CAP) break
      }
      if (__seen.size >= __UNION_CAP) break
    }
    if (__seen.size === 0) return []

    const __job_ids = Array.from(__seen)
    const __raws    = await redis.mget(...__job_ids.map(__KEY_SRV))

    const __out: pet_server_result[] = []
    for (const __raw of __raws) {
      if (!__raw) continue
      let __rec: pet_server_record
      try { __rec = JSON.parse(__raw) as pet_server_record } catch { continue }
      if (__rec.game_id !== input.game_id) continue
      __out.push({
        job_id     : __rec.job_id,
        place_id   : __rec.place_id,
        players    : __rec.players,
        max_players: __rec.max_players,
        pets       : __rec.pets,
        age        : Math.max(0, Math.floor((__now - __rec.updated_at_ms) / 1000)),
      })
    }

    __out.sort((a, b) => b.players - a.players)
    return __out.slice(0, input.max)
  } catch {
    return []
  }

}
