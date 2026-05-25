// - per-user, in-memory sliding-window rate limiter. used by mutating slash commands so a single   - \\
// - staff member can't spam a command to exhaust plan quota or DoS the dashboard API. process-      - \\
// - local (bot runs as 1 pm2 process per package), losses on restart are acceptable — the dashboard - \\
// - has its own rate-limit gate as the authoritative ceiling. memory is bounded by periodic        - \\
// - eviction at __sweep_every_ms — see __sweep().                                                    - \\

interface __bucket {
  // - timestamps (ms) of recent calls, oldest first. trimmed on every check. - \\
  hits: number[]
}

const __buckets         = new Map<string, __bucket>()
const __sweep_every_ms  = 5 * 60 * 1000        // - drop fully-aged buckets every 5min to bound memory - \\
let   __last_sweep_at   = Date.now()

/**
 * @description trim buckets whose hits are all older than the configured window. cheap O(n) walk
 *   over the map; runs at most once per __sweep_every_ms so concurrent checks don't all evict.
 * @param {number} now_ms
 * @param {number} window_ms - the longest window any caller might use; buckets older than this can be dropped wholesale
 * @returns {void}
 */
function __sweep(now_ms: number, window_ms: number): void {

  if (now_ms - __last_sweep_at < __sweep_every_ms) return
  __last_sweep_at = now_ms
  for (const [key, b] of __buckets) {
    b.hits = b.hits.filter(t => t > now_ms - window_ms)
    if (b.hits.length === 0) __buckets.delete(key)
  }

}

export interface rate_limit_result {
  allowed     : boolean
  retry_after_s: number  // - seconds until at least 1 slot frees up. 0 when allowed. - \\
}

/**
 * @description check-and-record. if the bucket has fewer than `max` hits inside `window_ms`, the
 *   call is allowed and the current timestamp is recorded. otherwise allowed=false and the caller
 *   can use `retry_after_s` to tell the user when to try again.
 * @param {string} key       - composite scope key, typically `${command}:${user_id}`
 * @param {number} window_ms - sliding window length
 * @param {number} max       - max hits per window
 * @returns {rate_limit_result}
 */
export function check(

  key      : string,
  window_ms: number,
  max      : number,

): rate_limit_result {

  const now = Date.now()
  __sweep(now, window_ms)

  const b = __buckets.get(key) ?? { hits: [] }
  // - drop expired hits in this bucket - \\
  b.hits = b.hits.filter(t => t > now - window_ms)

  if (b.hits.length >= max) {
    const oldest = b.hits[0]
    const retry  = Math.max(1, Math.ceil((oldest + window_ms - now) / 1000))
    return { allowed: false, retry_after_s: retry }
  }

  b.hits.push(now)
  __buckets.set(key, b)
  return { allowed: true, retry_after_s: 0 }

}
