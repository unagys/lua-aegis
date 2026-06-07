import { get_redis }        from '@core/cache/redis'
import { check_rate_limit }  from '@core/security/rateLimit'

// - per-account REST API rate limiter, keyed by plan (Pro 60/20s, Pro+ 120/20s, Max unlimited).     - \\
// - Redis-backed so the counter is shared across processes and survives a single restart; degrades  - \\
// - to the in-memory limiter when REDIS_URL is unset (dev) or Redis hiccups, so a Redis blip never   - \\
// - hard-blocks a paying customer's API. fixed 20-second window: a fresh key per 20s wall-clock      - \\
// - bucket, INCR + a TTL just past the window. cheap (one pipeline round-trip).                       - \\

const __WINDOW_MS = 20_000

export interface rate_result {
  allowed  : boolean
  remaining: number
  reset_ms : number
}

/**
 * @description per-account REST API rate check. Infinity cap = unlimited (Max plan) — short-circuits
 *   with no Redis call. finite caps use a Redis fixed 20s window, falling back to the in-memory
 *   limiter when Redis is unavailable.
 * @param {string} account_id - the owning account id (counter is per-account, not per-IP)
 * @param {number} max_per_window - the plan's request ceiling per 20s window; Infinity = no limit
 * @returns {Promise<rate_result>}
 */
export async function check_account_api_rate(
  account_id    : string,
  max_per_window: number,
): Promise<rate_result> {

  // - Max plan: no per-account limit. - \\
  if (!Number.isFinite(max_per_window)) {
    return { allowed: true, remaining: Number.MAX_SAFE_INTEGER, reset_ms: __WINDOW_MS }
  }

  const __redis = get_redis()
  if (!__redis) {
    // - no Redis configured → in-memory 20s window (per-process). - \\
    return check_rate_limit(`api_acct:${account_id}`, __WINDOW_MS, max_per_window)
  }

  // - fixed 20s bucket: one key per 20s wall-clock slot, shared across processes. - \\
  const __slot = Math.floor(Date.now() / __WINDOW_MS)
  const __key  = `rl:api:acct:${account_id}:${__slot}`

  try {
    const __pipe = __redis.pipeline()
    __pipe.incr(__key)
    __pipe.pexpire(__key, __WINDOW_MS + 5_000)
    const __res = await __pipe.exec()

    const __count     = Number(__res?.[0]?.[1] ?? 0)
    const __remaining = Math.max(0, max_per_window - __count)
    const __reset_ms  = __WINDOW_MS - (Date.now() % __WINDOW_MS)

    return { allowed: __count <= max_per_window, remaining: __remaining, reset_ms: __reset_ms }

  } catch (e) {

    // - Redis error → fall back to the in-memory limiter rather than fail-open or hard-block. - \\
    console.log('[ - API_RATE - ] redis error, in-memory fallback:', (e as Error).message)
    return check_rate_limit(`api_acct:${account_id}`, __WINDOW_MS, max_per_window)

  }

}
