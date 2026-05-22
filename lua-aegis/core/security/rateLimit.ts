// - sliding window rate limiter using in-memory store - \\
// - for production: replace with Redis-backed store via services/cache/redis.ts - \\

const __windows = new Map<string, { count: number; reset_at: number }>()

// - hard cap on the bucket map to prevent slow OOM from rotating-IP botnets. without this, every - \\
// - unique `endpoint:ip` from a botnet creates a permanent entry (replaced on expiry but never    - \\
// - removed when the same source never comes back). 1M unique sources × ~200 bytes/entry ≈ 200MB   - \\
// - heap, slow OOM in days/weeks. JS Map iteration is insertion order, so the first key is the     - \\
// - oldest — when adding a NEW entry would push past the cap, evict the oldest first.               - \\
const __RATE_LIMIT_CAP = 100_000

/**
 * @description check if a key has exceeded the rate limit. supports variable cost so a single
 *   request can charge more than one unit against the bucket — useful when a "request" actually
 *   represents multiple expensive operations (e.g. a batch endpoint that fans out N upstream calls,
 *   where the rate-limit should reflect actual upstream work, not API call count).
 * @param {string} key - unique identifier (e.g., ip:endpoint)
 * @param {number} window_ms - window duration in ms
 * @param {number} max - max units per window
 * @param {number} [cost] - units to charge for this call (default 1). cost=0 is allowed and useful
 *                          for "peek" checks that don't consume the bucket.
 * @returns {{ allowed: boolean; remaining: number; reset_ms: number }}
 */
export function check_rate_limit(
  key       : string,
  window_ms : number,
  max       : number,
  cost      : number = 1,
): { allowed: boolean; remaining: number; reset_ms: number } {
  const now   = Date.now()
  const entry = __windows.get(key)
  const __c   = Math.max(0, Math.floor(cost))

  if (!entry || now > entry.reset_at) {
    // - only enforce cap when creating a NEW entry; updating an existing key doesn't grow the Map. - \\
    if (!entry && __windows.size >= __RATE_LIMIT_CAP) {
      const __oldest = __windows.keys().next().value
      if (__oldest !== undefined) __windows.delete(__oldest)
    }
    __windows.set(key, { count: __c, reset_at: now + window_ms })
    return { allowed: __c <= max, remaining: Math.max(0, max - __c), reset_ms: now + window_ms }
  }

  entry.count += __c
  const remaining = Math.max(0, max - entry.count)
  return {
    allowed   : entry.count <= max,
    remaining,
    reset_ms  : entry.reset_at,
  }
}

/**
 * @description get rate limit response headers
 * @param {number} max
 * @param {number} remaining
 * @param {number} reset_ms
 * @returns {Record<string, string>}
 */
export function rate_limit_headers(
  max      : number,
  remaining: number,
  reset_ms : number,
): Record<string, string> {
  return {
    'X-RateLimit-Limit'    : String(max),
    'X-RateLimit-Remaining': String(remaining),
    'X-RateLimit-Reset'    : String(Math.ceil(reset_ms / 1000)),
    'Retry-After'          : String(Math.ceil((reset_ms - Date.now()) / 1000)),
  }
}

// !!! v9 BUCKET KEY HELPERS !!! \\

// - per-IP bucket keys defeat brute force from a single host but a botnet rotating IPs walks      - \\
// - around them. v9 augments with per-key + per-script buckets so the lockout follows the         - \\
// - credential being attacked, not just the source. all three buckets stack — a request must      - \\
// - pass ALL of (ip, key, script) buckets to be allowed.                                            - \\
// - storage is still in-memory and per-process; documented limitation. nonce_store covers the      - \\
// - cross-instance replay window separately, which is the actual attack we'd lose to multi-process. - \\

/**
 * @description bucket key shape: `${endpoint}:ip:${ip}` — the legacy per-source bucket.
 * @param {string} endpoint - bucket name (e.g. 'whitelist_init', 'heartbeat')
 * @param {string} ip
 * @returns {string}
 */
export function rl_key_ip(endpoint: string, ip: string): string {
  return `${endpoint}:ip:${ip}`
}

/**
 * @description bucket key shape: `${endpoint}:key:${prefix}` — locks attempts on a specific key
 *   after N failures within the window. uses a short prefix (first 12 chars) so the bucket name
 *   never logs the full key in observability tooling.
 * @param {string} endpoint
 * @param {string} key_value - raw key string; we slice internally
 * @returns {string}
 */
export function rl_key_credential(endpoint: string, key_value: string): string {
  return `${endpoint}:key:${key_value.slice(0, 12)}`
}

/**
 * @description bucket key shape: `${endpoint}:script:${uuid}` — wide-radius brake against
 *   enumeration scans hitting a single script with many keys.
 * @param {string} endpoint
 * @param {string} script_uuid
 * @returns {string}
 */
export function rl_key_script(endpoint: string, script_uuid: string): string {
  return `${endpoint}:script:${script_uuid}`
}
