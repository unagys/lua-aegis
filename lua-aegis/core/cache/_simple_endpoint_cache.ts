import { get_redis } from '@core/cache/redis'

// - generic factory for simple per-endpoint Redis caches. extracts the common shape used by         - \\
// - core/cache/projects_users_cache.ts + account_details_cache.ts + rewards_overview_cache.ts:       - \\
// -  · get      — JSON-parse the cached blob or return null on miss / redis down                    - \\
// -  · seed     — JSON-stringify + SET with EX TTL (errors swallowed silently)                       - \\
// -  · invalidate — DEL one or more keys                                                              - \\
// -                                                                                                    - \\
// - Use this for endpoints whose payload doesn't need specialized secret-stripping or post-cache      - \\
// - merging. Endpoints that do (account_details, rewards_overview) keep their bespoke modules.        - \\

export interface EndpointCache {
  get        : (key_id: string) => Promise<unknown | null>
  seed       : (key_id: string, payload: unknown, ttl_s?: number) => Promise<void>
  invalidate : (key_id: string) => Promise<void>
}

/**
 * @description build a small cache object for one endpoint. all keys live under one prefix; pass a
 *   composite id (e.g. `${project_id}:${user_id}`) when you need a multi-part cache key.
 * @param prefix         - redis key prefix · convention `<domain>:<lookup>` e.g. `projects:list`
 * @param default_ttl_s  - default TTL in seconds; per-call override allowed via seed's third arg
 * @returns the cache helper
 */
export function make_endpoint_cache(prefix: string, default_ttl_s = 60): EndpointCache {

  const __key = (id: string) => `${prefix}:${id}`

  return {

    async get(key_id) {

      const redis = get_redis()
      if (!redis) return null
      try {
        const raw = await redis.get(__key(key_id))
        return raw ? JSON.parse(raw) : null
      } catch {
        return null
      }

    },

    async seed(key_id, payload, ttl_s = default_ttl_s) {

      const redis = get_redis()
      if (!redis) return
      try {
        await redis.set(__key(key_id), JSON.stringify(payload), 'EX', ttl_s)
      } catch {
        // - swallow - \\
      }

    },

    async invalidate(key_id) {

      const redis = get_redis()
      if (!redis) return
      try {
        await redis.del(__key(key_id))
      } catch {
        // - swallow - \\
      }

    },

  }

}
