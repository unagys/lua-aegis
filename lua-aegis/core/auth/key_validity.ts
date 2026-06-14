import { createHash }        from 'node:crypto'
import { get_redis }         from '@core/cache/redis'
import { user_by_key_global } from '@core/database/dal/users'
import { unused_get_by_value } from '@core/database/dal/unused_keys'

// - lightweight, READ-ONLY "is this script_key a real, usable key" check for high-frequency          - \\
// - endpoints (Pet Finder). it does NOT claim/migrate/bind anything like core/auth/key_resolver.ts —  - \\
// - it only answers yes/no. the verdict is cached in Redis so thousands of sync/get requests collapse - \\
// - to ~1 Supabase read per key per window (egress guard). a key revoked/banned mid-window keeps      - \\
// - working on pet_finder for at most the positive-cache TTL — an accepted trade for egress.          - \\
// -                                                                                                    - \\
// - reuses the existing global DALs (user_by_key_global, unused_get_by_value) — no new SQL.            - \\

const __KEY        = (h: string) => `pf:keyok:${h}`
const __POS_TTL_S  = 5 * 60                              // - valid key cached 5 min                   - \\
const __NEG_TTL_S  = 60                                  // - invalid key cached 60s (anti-spam floor) - \\

// - egress circuit breaker. an attacker rotating the `k` param sends a DISTINCT 32-char key each      - \\
// - request — every one is a cache MISS (defeating the negative cache) AND lands in its own per-key    - \\
// - rate-limit bucket (defeating that too), so without a global cap each junk key would cost a Supabase - \\
// - read. this bounds the number of cache-miss DB validations per window across ALL callers. when the   - \\
// - window budget is spent, further UNCACHED keys are rejected (fail-closed) — already-cached valid     - \\
// - keys keep working untouched, so steady-state legit traffic is unaffected. tune __BUDGET_MAX up if   - \\
// - organic growth ever pushes the legit first-seen-key rate past it.                                   - \\
const __BUDGET_KEY   = 'pf:keyck:budget'
const __BUDGET_MAX   = 6000                              // - cache-miss DB validations per window     - \\
const __BUDGET_WIN_S = 60

/**
 * @description check whether a script_key is a real, non-banned, non-expired key in ANY project.
 *   cache-aside in Redis (positive 5 min / negative 60s); falls straight through to the DB when
 *   Redis is unavailable. never throws — a DB error resolves to false (fail-closed).
 * @param {string} k - the caller's script_key
 * @returns {Promise<boolean>}
 */
export async function pf_key_is_valid(k: string): Promise<boolean> {

  if (typeof k !== 'string' || k.length === 0) return false

  const redis = get_redis()
  const __h   = createHash('sha256').update(k).digest('hex').slice(0, 24)

  if (redis) {
    try {
      const __cached = await redis.get(__KEY(__h))
      if (__cached === '1') return true
      if (__cached === '0') return false
    } catch { /* fall through to DB */ }

    // - cache MISS → charge the per-window egress budget BEFORE hitting Supabase. over budget = treat - \\
    // - as invalid without a DB round-trip (caps a `k`-rotation read flood at __BUDGET_MAX/window).    - \\
    try {
      const __used = await redis.incr(__BUDGET_KEY)
      if (__used === 1) await redis.expire(__BUDGET_KEY, __BUDGET_WIN_S)
      if (__used > __BUDGET_MAX) return false
    } catch { /* budget best-effort — fall through to DB */ }
  }

  const __ok = await __check_db(k)

  if (redis) {
    try { await redis.set(__KEY(__h), __ok ? '1' : '0', 'EX', __ok ? __POS_TTL_S : __NEG_TTL_S) }
    catch { /* swallow — cache seed is best-effort */ }
  }

  return __ok

}

/**
 * @description resolve key validity straight from Supabase. a claimed `users` row must not be banned
 *   and not past key_expire; an unclaimed `unused_keys` row must not be past key_expire. anything
 *   else (not found / error) is invalid.
 * @param {string} k - the caller's script_key
 * @returns {Promise<boolean>}
 */
async function __check_db(k: string): Promise<boolean> {

  const __now_s = Math.floor(Date.now() / 1000)

  const __user = await user_by_key_global(k).catch(() => null)
  if (__user) {
    if (__user.status === 'banned')                                       return false
    if (__user.key_expire != null && __user.key_expire < __now_s)        return false
    return true
  }

  const __unused = await unused_get_by_value(k).catch(() => null)
  if (__unused) {
    if (__unused.key_expire != null && __unused.key_expire < __now_s)    return false
    return true
  }

  return false

}
