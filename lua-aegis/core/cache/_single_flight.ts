import { get_redis }              from '@core/cache/redis'
import { record_cache_hit,
         record_cache_miss,
         record_cache_stale }    from '@core/cache/_metrics'

// - cache stampede protection (single-flight) + stale-on-error fallback.                            - \\
// -                                                                                                  - \\
// - PROBLEM: when a cached key expires under load, every concurrent request misses → every one      - \\
// - hits the DB → N redundant queries + N re-seeds. for a hot endpoint at 100 RPS this is a 100×    - \\
// - amplification spike that can topple Postgres connections.                                        - \\
// -                                                                                                   - \\
// - SOLUTION: 1st caller acquires a short-lived SETNX lock + does the DB load + seeds Redis.        - \\
// - concurrent callers see the lock, short-poll the cache (10× 100ms), and pick up the fresh value. - \\
// - if the lock-holder fails or polling exhausts, fall back to direct load (worst case = original   - \\
// - behavior, no regression).                                                                        - \\
// -                                                                                                   - \\
// - STALE FALLBACK: every successful load is ALSO written to `stale:{key}` with 10× TTL. if a DB     - \\
// - load throws (PG flap, network blip, query timeout), serve the stale value before propagating    - \\
// - the error. keeps the dashboard responsive during infra hiccups instead of 500-ing.                - \\
// -                                                                                                    - \\
// - METRICS: hits / misses / stale-fallback counters auto-recorded against the `namespace` arg —      - \\
// - dumped every 5 min via _metrics.ts. no per-callsite wiring needed.                                  - \\
// -                                                                                                     - \\
// - GRACEFUL DEGRADATION: when Redis is null (REDIS_URL unset / down), bypass all caching and run     - \\
// - `load()` directly. zero behavior change for dev / outage.                                           - \\

const __LOCK_TTL_S        = 5         // - lock auto-expires in 5s in case the loader dies / hangs - \\
const __LOAD_TIMEOUT_MS   = 4_000     // - load() soft timeout. MUST be < __LOCK_TTL_S × 1000 so the lock-holder - \\
                                       // - never outlasts its lock; otherwise concurrent callers would acquire a    - \\
                                       // - fresh lock + start a parallel load = stampede protection breaks.          - \\
const __POLL_INTERVAL_MS  = 100       // - 10 × 100ms = 1s max wait for concurrent loader to finish - \\
const __POLL_ATTEMPTS     = 10
const __STALE_MULT        = 3         // - stale:{key} TTL = 3× the fresh TTL. dropped from 10× to bound Redis memory  - \\
                                       // - on high-cardinality caches. 3× still buys ~3min fallback on 60s caches —     - \\
                                       // - usually enough to ride out a DB hiccup without blowing prod memory.           - \\
const __MAX_PAYLOAD_BYTES = 2_000_000 // - 2MB cap. JSON values larger than this skip cache seed (logged) — prevents     - \\
                                       // - 50MB Redis SETs on outsize projects (100k+ rows). caller still gets the data;  - \\
                                       // - just no caching for that response.                                              - \\

/**
 * @description get-or-load with stampede protection + stale-on-error.
 *   reads `key` from Redis. on miss, acquires a SETNX lock on `lock:{key}`. lock-holder runs
 *   `load()`, writes both `key` (TTL ttl_s) and `stale:{key}` (TTL ttl_s × 10). lock-losers
 *   poll the cache for up to 1s, falling back to direct load if still empty.
 *
 *   when `load()` throws, check `stale:{key}` — if present, return it (logged as stale-fallback)
 *   instead of propagating the error.
 *
 * @template T - the cached value type. must be JSON-serializable.
 * @param {string}            namespace - short label for metrics (e.g. 'proj:users:project')
 * @param {string}            key       - full Redis key (including namespace prefix)
 * @param {number}            ttl_s     - fresh TTL in seconds (stale TTL = ttl_s × 10)
 * @param {() => Promise<T>}  load      - DB / external loader, called only on cache miss
 * @returns {Promise<T>}
 */
export async function single_flight<T>(
  namespace: string,
  key      : string,
  ttl_s    : number,
  load     : () => Promise<T>,
): Promise<T> {

  const __r = get_redis()
  if (!__r) {
    // - no Redis: bypass everything, hit the DB directly. neither hit nor miss is recorded because - \\
    // - the namespace would always read 0% — misleading. count it as a miss when redis is up.       - \\
    return load()
  }

  // !!! FAST PATH — cache hit !!! \\
  try {
    const __cached = await __r.get(key)
    if (__cached !== null) {
      record_cache_hit(namespace)
      return JSON.parse(__cached) as T
    }
  } catch {
    // - swallow read error; treat as miss and continue. - \\
  }

  record_cache_miss(namespace)

  // !!! ACQUIRE LOCK !!! \\
  // - SET NX EX = atomic single-instance lock. only the winning caller runs the loader. - \\
  const __lock = `lock:${key}`
  let __got: 'OK' | null = null
  try {
    __got = await __r.set(__lock, '1', 'EX', __LOCK_TTL_S, 'NX') as 'OK' | null
  } catch {
    __got = null
  }

  if (__got === 'OK') {

    // !!! LOCK WINNER — load + seed - \\
    try {

      // - load with soft timeout. if load runs past __LOAD_TIMEOUT_MS, the lock-holder bails out so  - \\
      // - the lock can be released cleanly + the next caller retries. without this guard, a slow DB  - \\
      // - query >5s lets the lock auto-expire, parallel callers acquire fresh locks, and stampede     - \\
      // - protection breaks.                                                                          - \\
      const __value = await Promise.race([
        load(),
        new Promise<never>((_, reject) => setTimeout(
          () => reject(new Error(`load timeout >${__LOAD_TIMEOUT_MS}ms`)),
          __LOAD_TIMEOUT_MS,
        )),
      ])

      // - size-cap guard: skip cache seed for outsize payloads. response still flows to the caller   - \\
      // - (we've already loaded the data); we just don't pollute Redis with multi-MB values. logged   - \\
      // - so operators can spot the namespace + raise pagination or restructure.                       - \\
      const __json = JSON.stringify(__value)
      if (__json.length > __MAX_PAYLOAD_BYTES) {
        console.log(`[ - CACHE - ] ${namespace} skip seed: payload ${(__json.length / 1024 / 1024).toFixed(1)}MB > 2MB cap`)
        return __value
      }

      // - dual write: fresh value + stale fallback. parallel so we don't block on Redis round-trips. - \\
      // - errors swallowed: cache write failure must not break the response.                          - \\
      try {
        await Promise.all([
          __r.set(key,            __json, 'EX', ttl_s),
          __r.set(`stale:${key}`, __json, 'EX', ttl_s * __STALE_MULT),
        ])
      } catch { /* cache write best-effort */ }

      return __value

    } catch (load_err) {

      // !!! LOADER FAILED — try stale fallback !!! \\
      try {
        const __stale = await __r.get(`stale:${key}`)
        if (__stale !== null) {
          record_cache_stale(namespace)
          console.log(`[ - CACHE - ] ${namespace} load failed; serving stale (${(load_err as Error).message})`)
          return JSON.parse(__stale) as T
        }
      } catch { /* fall through to throw original error */ }

      throw load_err

    } finally {

      try { await __r.del(__lock) } catch { /* lock auto-expires anyway */ }

    }

  }

  // !!! LOCK LOSER — poll cache for the fresh value !!! \\
  for (let i = 0; i < __POLL_ATTEMPTS; i++) {
    await new Promise(r => setTimeout(r, __POLL_INTERVAL_MS))
    try {
      const __c2 = await __r.get(key)
      if (__c2 !== null) {
        record_cache_hit(namespace)   // - second-chance hit after waiting for the lock-holder - \\
        return JSON.parse(__c2) as T
      }
    } catch { /* keep polling */ }
  }

  // - polling exhausted (loader still running, slow, or died before seeding). do the load ourselves. - \\
  // - worst case: same as no-stampede-protection baseline.                                            - \\
  return load()

}
