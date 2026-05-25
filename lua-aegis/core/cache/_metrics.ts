// - per-namespace cache hit/miss counters. process-local (no Redis cost). dumped to console every  - \\
// - 5 minutes via setInterval, then reset. .unref() prevents the interval from keeping Node alive  - \\
// - past intended shutdown.                                                                        - \\
// -                                                                                                 - \\
// - usage: every cache read site calls record_cache_hit(ns) on hit, record_cache_miss(ns) on miss. - \\
// - single_flight() does this automatically — most callers will never touch these directly.        - \\
// -                                                                                                 - \\
// - the namespace string identifies the cache (e.g. 'proj:users:project', 'script:id'). after 24h   - \\
// - in prod, grep `[ - CACHE - ]` log lines to find low-hit-rate namespaces and either raise TTL    - \\
// - or kill the cache outright.                                                                     - \\

interface __counter { hits: number; misses: number; stale: number }

const __counts: Record<string, __counter> = {}

function __bucket(ns: string): __counter {
  return __counts[ns] ??= { hits: 0, misses: 0, stale: 0 }
}

/**
 * @description bump the hit counter for a cache namespace.
 * @param {string} ns - cache namespace (e.g. 'proj:users:project')
 * @returns {void}
 */
export function record_cache_hit(ns: string): void { __bucket(ns).hits++ }

/**
 * @description bump the miss counter for a cache namespace.
 * @param {string} ns - cache namespace
 * @returns {void}
 */
export function record_cache_miss(ns: string): void { __bucket(ns).misses++ }

/**
 * @description bump the stale-fallback counter (cache miss + DB load failed, served prior value).
 * @param {string} ns - cache namespace
 * @returns {void}
 */
export function record_cache_stale(ns: string): void { __bucket(ns).stale++ }

// - 5-minute dump interval. format: `ns hits/total (rate%)` per cache, space-separated.            - \\
// - guarded against unref-not-supported environments (e.g. some bundlers). disabled in tests via    - \\
// - NODE_ENV=test so the interval doesn't leak across test runs.                                    - \\
if (process.env.NODE_ENV !== 'test') {

  const __t = setInterval(() => {

    const __parts: string[] = []
    for (const [ns, c] of Object.entries(__counts)) {
      const __total = c.hits + c.misses
      if (__total === 0 && c.stale === 0) continue
      const __rate = __total === 0 ? 0 : Math.round((c.hits / __total) * 100)
      const __sfx  = c.stale > 0 ? ` stale=${c.stale}` : ''
      __parts.push(`${ns} ${c.hits}/${__total} (${__rate}%)${__sfx}`)
    }
    if (__parts.length > 0) console.log(`[ - CACHE - ] ${__parts.join('  ')}`)

    for (const k of Object.keys(__counts)) __counts[k] = { hits: 0, misses: 0, stale: 0 }

  }, 5 * 60 * 1000)

  if (typeof __t.unref === 'function') __t.unref()

}
