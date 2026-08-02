import { createHash }             from 'node:crypto'
import { statSync, readFileSync } from 'node:fs'
import { get_redis }              from '@core/cache/redis'

// - server-side cache for the rendered Lua loader sources served by /scripts/v4/req/*. replaces the   - \\
// - old CF s-maxage=3600 strategy — moved off the edge because a 1h TTL made deploys feel laggy       - \\
// - (users got the previous loader for up to an hour after `npm run build-loader`, and the            - \\
// - OUTDATED_LOADER re-fetch path looped the same CF cache back at itself).                            - \\
// -                                                                                                    - \\
// - cache identity embeds the file's mtimeMs plus an optional render variant: a rebuild or runtime      - \\
// - contract rotation misses the old key → reads disk → seeds the new key. old entries expire by TTL.  - \\
// - deploy is effectively instant from the client's perspective and we never serve stale bytes.        - \\
// - manual flush still available via `redis-cli DEL loader:src:*` when needed.                          - \\
// -                                                                                                      - \\
// - graceful degradation: Redis down → fall through to readFileSync. mtime stat is microseconds-fast    - \\
// - (kernel-cached) so the per-request cost when Redis is up is one extra stat + one GET.                - \\

const __DEFAULT_TTL_S = 3600

// - per-phase timing emitted alongside the value so route handlers can format `Server-Timing` headers - \\
// - for client-side breakdown of "where did the time go on this request". diagnostic surface added     - \\
// - when user reported the loader felt slow despite the Redis cache — needed evidence on whether the    - \\
// - bottleneck is stat / redis / disk before deciding the fix.                                          - \\
export interface load_loader_src_timings {
  cache_hit: boolean   // - true when Redis returned a hit; false on miss / Redis down                    - \\
  stat_ms  : number    // - statSync(file_path) duration                                                  - \\
  redis_ms : number    // - Redis GET duration (0 when Redis is null)                                     - \\
  disk_ms  : number    // - readFileSync duration (0 when cache hit, no disk read needed)                  - \\
  render_ms: number    // - opts.render() duration (0 when no render or cache hit)                         - \\
}

export interface load_loader_src_result {
  value   : string
  mtime_ms: number    // - source file mtime used as one component of the opaque identity                 - \\
  identity: string    // - opaque cache/ETag identity bound to file version and render variant             - \\
  timings : load_loader_src_timings
}

/**
 * @description derive an opaque cache identity from the source revision and every input that can
 *   change rendered wire bytes. hashing keeps secrets and derived key material out of Redis keys.
 * @param {string} prefix - source namespace
 * @param {number} mtime_ms - source file modification time
 * @param {string} variant - caller-owned render contract; empty for byte-static sources
 * @returns {string} lowercase SHA-256 identity
 */
export function loader_src_cache_identity(prefix: string, mtime_ms: number, variant = ''): string {

  return createHash('sha256')
    .update(prefix)
    .update('\0')
    .update(String(mtime_ms))
    .update('\0')
    .update(variant)
    .digest('hex')

}

/**
 * @description load a static Lua source file from disk through a per-mtime Redis cache. on cache
 *   hit returns the cached bytes; on miss reads the file, optionally runs `render` (e.g. placeholder
 *   substitution), seeds Redis, returns the rendered text. when `render` is undefined the raw file
 *   bytes are cached as-is.
 *
 *   cache key shape: `loader:src:<prefix>:<identity>` — the identity binds file mtime and an
 *   optional render variant so runtime configuration changes cannot reuse stale rendered bytes.
 *
 * @param {object} opts
 * @param {string} opts.file_path - absolute path to the file on disk
 * @param {string} opts.prefix    - cache key prefix, e.g. `luaegisinit_prod` / `msg_module`
 * @param {string} [opts.variant] - stable identity for non-file inputs consumed by render; the
 *   value is hashed and never included directly in the Redis key
 * @param {(raw: string) => string} [opts.render] - optional transform applied AFTER reading from
 *   disk and BEFORE seeding the cache. used for placeholder substitution so the cached payload is
 *   the final wire bytes.
 * @param {number} [opts.ttl_s=3600] - Redis TTL in seconds. matches the previous CF s-maxage so
 *   the worst-case staleness window doesn't get longer than what we had before.
 * @returns {Promise<load_loader_src_result>} the rendered Lua source plus per-phase timings.
 * @throws on disk read failure (no cache + no file = no response).
 */
export async function load_loader_src(opts: {
  file_path: string
  prefix   : string
  variant ?: string
  render  ?: (raw: string) => string
  ttl_s   ?: number
}): Promise<load_loader_src_result> {

  const __timings: load_loader_src_timings = { cache_hit: false, stat_ms: 0, redis_ms: 0, disk_ms: 0, render_ms: 0 }

  // - stat first so the cache key embeds the current file mtime. a rebuilt loader.obfuscated.luau    - \\
  // - lands with a new mtime → cold miss → disk read + reseed. no purge needed.                       - \\
  const __t_stat   = performance.now()
  const __mtime_ms = statSync(opts.file_path).mtimeMs
  __timings.stat_ms = performance.now() - __t_stat

  const __identity = loader_src_cache_identity(opts.prefix, __mtime_ms, opts.variant)
  const __key      = `loader:src:${opts.prefix}:${__identity}`
  const __ttl_s    = opts.ttl_s ?? __DEFAULT_TTL_S

  // - Redis GET; on any error / Redis down, fall through to disk read. cache MUST NOT block serving. - \\
  const __redis = get_redis()
  if (__redis) {
    const __t_redis = performance.now()
    try {
      const __cached = await __redis.get(__key)
      __timings.redis_ms = performance.now() - __t_redis
      if (__cached !== null) {
        __timings.cache_hit = true
        return { value: __cached, mtime_ms: __mtime_ms, identity: __identity, timings: __timings }
      }
    } catch (e) {
      __timings.redis_ms = performance.now() - __t_redis
      console.log(`[ - LOADER_SRC_CACHE - ] redis get failed (${opts.prefix}):`, (e as Error).message)
    }
  }

  // - cache miss / Redis down. read fresh + render + seed.                                            - \\
  const __t_disk = performance.now()
  const __raw    = readFileSync(opts.file_path, 'utf-8')
  __timings.disk_ms = performance.now() - __t_disk

  const __t_render = performance.now()
  const __rendered = opts.render ? opts.render(__raw) : __raw
  __timings.render_ms = performance.now() - __t_render

  // - fire-and-forget seed. if Redis goes down between GET and SET, we just don't cache this request. - \\
  if (__redis) {
    void __redis.set(__key, __rendered, 'EX', __ttl_s).catch((e: Error) => {
      console.log(`[ - LOADER_SRC_CACHE - ] redis set failed (${opts.prefix}):`, e.message)
    })
  }

  return { value: __rendered, mtime_ms: __mtime_ms, identity: __identity, timings: __timings }

}
