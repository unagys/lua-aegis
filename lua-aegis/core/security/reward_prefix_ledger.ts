import { get_redis } from '@core/cache/redis'

// - cooldown + per-day claim accounting keyed on the NETWORK PREFIX hash (/24 v4, /64 v6).           - \\
// -                                                                                                   - \\
// - why: reward_clicks.visitor_id and hw_hash are client-authored, and the cooldown / max-keys DAL    - \\
// - lookups match on visitor_id FIRST — so rotating one cookie value resets both caps. the prefix     - \\
// - hash is server-derived from the socket address, which is the one identity input a farm can't      - \\
// - rotate for free.                                                                                   - \\
// -                                                                                                     - \\
// - why Redis and not a PG query: the prefix hash lives inside reward_clicks.fingerprint->>'ipp' with   - \\
// - no index, so filtering on it would seq-scan the hottest table in the funnel on every /start. these  - \\
// - counters are written once per successful claim and read once per /start.                             - \\
// -                                                                                                        - \\
// - this SUPPLEMENTS the existing visitor/ip checks, never replaces them. Redis down = these extra        - \\
// - checks silently no-op and the DAL-side gates still run.                                                - \\

const __cooldown_key = (reward_id: string, prefix_hash: string) => `rwd:pfx:cd:${reward_id}:${prefix_hash}`
const __daily_key    = (reward_id: string, prefix_hash: string) => `rwd:pfx:d:${reward_id}:${prefix_hash}`
const __daily_ttl_s  = 24 * 60 * 60

/**
 * @description record a successful claim for this reward + network prefix. arms the cooldown marker
 *   and bumps the rolling 24h claim counter. best-effort; never throws.
 * @param {string} reward_id
 * @param {string} prefix_hash  hashed network prefix of the claiming visitor
 * @param {number} cooldown_s   reward's cooldown window; 0 or less skips the cooldown marker
 * @returns {Promise<void>}
 */
export async function prefix_claim_mark(reward_id: string, prefix_hash: string, cooldown_s: number): Promise<void> {

  const redis = get_redis()
  if (!redis || !prefix_hash) return
  try {
    if (cooldown_s > 0) {
      await redis.set(__cooldown_key(reward_id, prefix_hash), '1', 'EX', Math.ceil(cooldown_s))
    }
    const n = await redis.incr(__daily_key(reward_id, prefix_hash))
    if (n === 1) await redis.expire(__daily_key(reward_id, prefix_hash), __daily_ttl_s)
  } catch {
    // - swallow - \\
  }

}

/**
 * @description seconds left on this prefix's cooldown for this reward.
 * @param {string} reward_id
 * @param {string} prefix_hash
 * @returns {Promise<number>} remaining seconds, or 0 when no cooldown is active / Redis is down
 */
export async function prefix_cooldown_remaining_s(reward_id: string, prefix_hash: string): Promise<number> {

  const redis = get_redis()
  if (!redis || !prefix_hash) return 0
  try {
    const ttl = await redis.ttl(__cooldown_key(reward_id, prefix_hash))
    return ttl > 0 ? ttl : 0
  } catch {
    return 0
  }

}

/**
 * @description how many keys this network prefix has claimed on this reward in the last 24h.
 * @param {string} reward_id
 * @param {string} prefix_hash
 * @returns {Promise<number>} 0 when unknown / Redis is down
 */
export async function prefix_claims_today(reward_id: string, prefix_hash: string): Promise<number> {

  const redis = get_redis()
  if (!redis || !prefix_hash) return 0
  try {
    const raw = await redis.get(__daily_key(reward_id, prefix_hash))
    const n   = raw ? parseInt(raw, 10) : 0
    return Number.isFinite(n) && n > 0 ? n : 0
  } catch {
    return 0
  }

}

/**
 * @description clear both counters for one reward + prefix. self-test support only; no production
 *   call site.
 * @param {string} reward_id
 * @param {string} prefix_hash
 * @returns {Promise<void>}
 */
export async function prefix_ledger_reset(reward_id: string, prefix_hash: string): Promise<void> {

  const redis = get_redis()
  if (!redis || !prefix_hash) return
  try {
    await redis.del(__cooldown_key(reward_id, prefix_hash), __daily_key(reward_id, prefix_hash))
  } catch {
    // - swallow - \\
  }

}
