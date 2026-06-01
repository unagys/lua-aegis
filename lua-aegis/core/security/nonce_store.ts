import { get_supabase } from '@core/database/supabase'
import { get_redis }    from '@core/cache/redis'

// - Nonce consumption for the v9 auth protocol. atomic check-and-set guarantees a given nonce can - \\
// - only be consumed once across all instances — defends against request replay.                   - \\
// -                                                                                                 - \\
// - Storage backends (in order of preference):                                                       - \\
// -   1. Redis — SETNX nonce:<scope>:<value> 1 EX ttl_s (sub-ms, no GC cron needed)                  - \\
// -   2. Postgres auth_nonces table (legacy fallback) — INSERT; PK conflict on SQLSTATE 23505 means  - \\
// -      already consumed. swept by cron in migration 033.                                            - \\
// -                                                                                                    - \\
// - The Redis path is taken when get_redis() returns a live client (REDIS_URL configured). When        - \\
// - Redis is unset OR a Redis call errors, we transparently fall back to the PG path — never error    - \\
// - out, never silently succeed. fail-closed: any unexpected error returns false.                       - \\
// -                                                                                                       - \\
// - DESIGN NOTE: in-memory rate limiters (rateLimit.ts) are still in-memory for now because per-request   - \\
// - DB writes there would 10× heartbeat cost. once Redis is in production, that's the next path to migrate. - \\

// !!! TYPES !!! \\

export type nonce_scope = 'init' | 'start' | 'heartbeat' | 'preload' | 'proxy'

// !!! M-3 fix: in-process bounded-set safety net !!! \\
// - first-pass replay catch BEFORE Redis/PG. if Redis is down AND the cron sweep stalls, the PG     - \\
// - table can otherwise grow ~2.5k rows/min unbounded. an in-proc Set bounded to __MEM_NONCE_CAP    - \\
// - entries (FIFO eviction) catches the recent-replay window (>90% of replay attempts) without      - \\
// - any external dependency. when Redis returns, in-proc + Redis are belt-and-suspenders. when      - \\
// - Redis is dead, in-proc is the only thing keeping the PG path from drowning.                      - \\
const __MEM_NONCE_CAP   = 10_000
const __mem_nonce_set   = new Set<string>()                  // - insertion-ordered, iteration FIFO - \\

function __mem_nonce_evict_if_full(): void {

  if (__mem_nonce_set.size < __MEM_NONCE_CAP) return
  const __oldest = __mem_nonce_set.values().next().value
  if (__oldest) __mem_nonce_set.delete(__oldest)

}

function __mem_nonce_has(scope: nonce_scope, nonce: string): boolean {

  return __mem_nonce_set.has(`${scope}:${nonce}`)

}

function __mem_nonce_add(scope: nonce_scope, nonce: string): void {

  __mem_nonce_evict_if_full()
  __mem_nonce_set.add(`${scope}:${nonce}`)

}

// !!! API !!! \\

/**
 * @description atomically consume a nonce. tries Redis first; falls back to Postgres on
 *   miss / error. fail-closed: returns false on any unexpected error (preserves replay-defense
 *   semantics). callers should treat false as "reject the request".
 * @param {string}      nonce  opaque token from the request envelope (16-128 hex chars)
 * @param {nonce_scope} scope  endpoint bucket — namespaces the nonce so an /init nonce can't
 *                              be replayed against /heartbeat etc.
 * @param {number}      ttl_s  seconds the nonce should remain reserved (must be > 0, <= 24h)
 * @returns {Promise<boolean>}  true when newly consumed; false on replay or error
 */
export async function consume_nonce(
  nonce: string,
  scope: nonce_scope,
  ttl_s: number,
): Promise<boolean> {

  // - basic input shape — defensive: a malformed nonce should never reach any backend. - \\
  if (typeof nonce !== 'string' || nonce.length < 16 || nonce.length > 128) return false
  if (ttl_s <= 0 || ttl_s > 24 * 60 * 60)                                   return false

  // - M-3 fix: in-proc first-pass replay catch. if Redis+cron both fail, this still bounds the     - \\
  // - PG write rate (replays of the most-recent 10k nonces never even reach the network).           - \\
  if (__mem_nonce_has(scope, nonce)) return false

  const redis = get_redis()
  if (redis) {
    try {
      // - SETNX EX = atomic SET-if-not-exists with TTL. returns 'OK' on first set, null on miss. - \\
      // - keyspace: nonce:<scope>:<value>. scoping prevents cross-endpoint replay.                - \\
      const result = await redis.set(`nonce:${scope}:${nonce}`, '1', 'EX', ttl_s, 'NX')
      if (result === 'OK') __mem_nonce_add(scope, nonce)
      return result === 'OK'
    } catch (e) {
      // - Redis transient failure → fall through to PG path. keeps request alive when Redis dies. - \\
      console.log('[ - NONCE_STORE - ] redis failure, falling back to PG:', (e as Error).message)
    }
  }

  const __pg_ok = await consume_nonce_db(nonce, scope, ttl_s)
  if (__pg_ok) __mem_nonce_add(scope, nonce)
  return __pg_ok

}

/**
 * @description Postgres-backed nonce consumption. INSERTs a row; PK conflict (SQLSTATE 23505)
 *   = already consumed = replay. errors are swallowed and treated as failure (fail-closed).
 *   exported for direct callers + tests; production code path goes through `consume_nonce`.
 * @param {string}      nonce
 * @param {nonce_scope} scope
 * @param {number}      ttl_s
 * @returns {Promise<boolean>}
 */
export async function consume_nonce_db(
  nonce: string,
  scope: nonce_scope,
  ttl_s: number,
): Promise<boolean> {

  if (typeof nonce !== 'string' || nonce.length < 16 || nonce.length > 128) return false
  if (ttl_s <= 0 || ttl_s > 24 * 60 * 60)                                   return false

  const __expires_at = new Date(Date.now() + ttl_s * 1000).toISOString()

  const { error } = await get_supabase()
    .from('auth_nonces')
    .insert({ nonce, scope, expires_at: __expires_at })

  if (!error) return true

  // - 23505 = unique_violation = replay; any other error = fail-closed. - \\
  const __code = (error as { code?: string }).code
  if (__code === '23505') return false

  console.log('[ - NONCE_STORE - ] PG insert failed (non-replay):', error.message)
  return false

}

/**
 * @description manual purge of expired Postgres-backed nonces. used by tests + as a fallback if
 *   the cron is disabled. when Redis is the active backend, nonces auto-expire via TTL — no purge
 *   needed. cron in migration 033 handles steady-state cleanup of the PG table.
 * @returns {Promise<void>}
 */
export async function purge_expired_nonces(): Promise<void> {

  const __now_iso = new Date().toISOString()
  await get_supabase()
    .from('auth_nonces')
    .delete()
    .lt('expires_at', __now_iso)

}
