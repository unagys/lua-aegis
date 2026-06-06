import { get_redis } from '@core/cache/redis'

// - boot-time sanity check for the session-cache Redis. the sess:row:<id> cache is a speed layer over - \\
// - PG, but a WHOLESALE purge (Redis restart with no AOF, or eviction under an allkeys-* policy) wipes - \\
// - every cached session at once → the next heartbeats stampede PG → mass "Connection Lost". the safe  - \\
// - config keeps purges to ONLY per-key TTL expiry + graceful volatile-ttl eviction when truly full.  - \\
// - read-only (CONFIG GET), null-safe, best-effort: managed Redis disables CONFIG, so a throw skips.   - \\

// - eviction policies that never touch a live session: noeviction rejects writes, volatile-* only      - \\
// - evict keys that already carry a TTL (sessions/nonces/rate-limits do; durable keys don't).          - \\
const __safe_policies = new Set([
  'noeviction',
  'volatile-ttl',
  'volatile-lru',
  'volatile-lfu',
  'volatile-random',
])

/**
 * @description warn at boot when the session-cache Redis is configured in a way that risks a wholesale
 *   purge: no AOF persistence (lost on crash/restart), no maxmemory ceiling (OOM-kill wipes all keys),
 *   or an allkeys-* eviction policy (evicts live sessions under pressure). read-only + non-fatal — only
 *   logs; never blocks boot. skips silently when Redis is disabled or CONFIG GET is unavailable.
 * @returns {Promise<void>}
 */
export async function assert_redis_session_safety(): Promise<void> {

  const redis = get_redis()
  if (!redis) return

  const __get_cfg = async (key: string): Promise<string> => {

    const __res = (await redis.config('GET', key)) as unknown as string[]
    return Array.isArray(__res) ? (__res[1] ?? '') : ''

  }

  try {

    const appendonly = await __get_cfg('appendonly')
    const maxmemory  = await __get_cfg('maxmemory')
    const policy     = await __get_cfg('maxmemory-policy')

    const __warnings: string[] = []
    if (appendonly !== 'yes')               __warnings.push(`appendonly=${appendonly || 'no'} — no AOF, cache lost on crash/restart → heartbeat stampede`)
    if (!maxmemory || maxmemory === '0')    __warnings.push('maxmemory=0 — no ceiling, an OOM-kill wipes every session at once')
    if (!__safe_policies.has(policy))       __warnings.push(`maxmemory-policy=${policy} — allkeys-* evicts live sessions; want volatile-ttl`)

    if (__warnings.length === 0) {
      console.log('[ - REDIS_HEALTH - ] session-cache OK (AOF on, maxmemory ceiling set, volatile eviction)')
      return
    }

    console.log('[ - REDIS_HEALTH - ] session-cache Redis at risk of a wholesale purge:')
    for (const __w of __warnings) console.log(`[ - REDIS_HEALTH - ]   - ${__w}`)
    console.log('[ - REDIS_HEALTH - ] fix: redis-cli CONFIG SET appendonly yes ; CONFIG SET maxmemory 2gb ; CONFIG SET maxmemory-policy volatile-ttl ; CONFIG REWRITE')

  } catch (e) {

    console.log('[ - REDIS_HEALTH - ] check skipped (CONFIG GET unavailable):', (e as Error).message)

  }

}
