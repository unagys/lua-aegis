import { get_supabase } from '@core/database/supabase'
import { get_redis }    from '@core/cache/redis'

// - Nonce consumption for the v9 auth protocol. atomic count-and-cap limits a given nonce to       - \\
// - max_uses consumptions (default 1 = single-use) across all instances — defends against replay.   - \\
// -                                                                                                 - \\
// - Storage backends (in order of preference):                                                       - \\
// -   1. Redis — INCR nonce:<scope>:<value> + first-use EX ttl_s; reject when count > max_uses        - \\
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

export type nonce_scope = 'init' | 'start' | 'heartbeat' | 'preload' | 'proxy' | 'rt' | 'resume' | 'pf_sync' | 'pf_get' | 'pf_ws'

// !!! M-3 fix: in-process bounded-set safety net !!! \\
// - first-pass replay catch BEFORE Redis/PG. if Redis is down AND the cron sweep stalls, the PG     - \\
// - table can otherwise grow ~2.5k rows/min unbounded. an in-proc Set bounded to __MEM_NONCE_CAP    - \\
// - entries (FIFO eviction) catches the recent-replay window (>90% of replay attempts) without      - \\
// - any external dependency. when Redis returns, in-proc + Redis are belt-and-suspenders. when      - \\
// - Redis is dead, in-proc is the only thing keeping the PG path from drowning.                      - \\
const __MEM_NONCE_CAP   = 10_000
const __mem_nonce_map   = new Map<string, number>()          // - insertion-ordered FIFO; value = uses seen on this node - \\

function __mem_nonce_evict_if_full(): void {

  if (__mem_nonce_map.size < __MEM_NONCE_CAP) return
  const __oldest = __mem_nonce_map.keys().next().value
  if (__oldest) __mem_nonce_map.delete(__oldest)

}

function __mem_nonce_count(scope: nonce_scope, nonce: string): number {

  return __mem_nonce_map.get(`${scope}:${nonce}`) ?? 0

}

function __mem_nonce_add(scope: nonce_scope, nonce: string): void {

  __mem_nonce_evict_if_full()
  const __k = `${scope}:${nonce}`
  __mem_nonce_map.set(__k, (__mem_nonce_map.get(__k) ?? 0) + 1)

}

// !!! API !!! \\

/**
 * @description atomically consume a nonce. tries Redis first; falls back to Postgres on
 *   miss / error. fail-closed: returns false on any unexpected error (preserves replay-defense
 *   semantics). callers should treat false as "reject the request".
 * @param {string}      nonce    opaque token from the request envelope (16-128 hex chars)
 * @param {nonce_scope} scope    endpoint bucket — namespaces the nonce so an /init nonce can't
 *                                be replayed against /heartbeat etc.
 * @param {number}      ttl_s    seconds the nonce should remain reserved (must be > 0, <= 24h)
 * @param {number}      max_uses how many times the nonce may be consumed before it counts as a
 *                                replay. default 1 = strictly single-use; heartbeat passes 6 to
 *                                tolerate HTTP-layer retries that resend the same nonce. clamped
 *                                to [1, 32]. only the Redis path honours >1 (PG stays single-use).
 * @returns {Promise<boolean>}   true when consumed within the cap; false on replay or error
 */
export async function consume_nonce(
  nonce: string,
  scope: nonce_scope,
  ttl_s: number,
  max_uses = 1,
): Promise<boolean> {

  // - basic input shape — defensive: a malformed nonce should never reach any backend. - \\
  if (typeof nonce !== 'string' || nonce.length < 16 || nonce.length > 128) return false
  if (ttl_s <= 0 || ttl_s > 24 * 60 * 60)                                   return false

  // - clamp defensively so a bad caller can never disable replay defense (max_uses<1) or blow it open. - \\
  const __max = max_uses >= 1 && max_uses <= 32 ? Math.floor(max_uses) : 1

  // - M-3 fix: in-proc first-pass replay catch. if Redis+cron both fail, this still bounds the     - \\
  // - PG write rate (replays of the most-recent 10k nonces never even reach the network). counts    - \\
  // - per-node uses so the fast-path only rejects once THIS node has already seen __max.            - \\
  if (__mem_nonce_count(scope, nonce) >= __max) return false

  const redis = get_redis()
  if (redis) {
    try {
      // - atomic INCR; the first hit pins the TTL (fixed window from first use). count <= __max →   - \\
      // - accept, else replay. keyspace nonce:<scope>:<value> — scoping prevents cross-endpoint use. - \\
      const __key   = `nonce:${scope}:${nonce}`
      const __count = await redis.incr(__key)
      if (__count === 1) await redis.expire(__key, ttl_s)
      const __ok = __count <= __max
      if (__ok) __mem_nonce_add(scope, nonce)
      return __ok
    } catch (e) {
      // - Redis transient failure → fall through to PG path. keeps request alive when Redis dies. - \\
      console.log('[ - NONCE_STORE - ] redis failure, falling back to PG:', (e as Error).message)
    }
  }

  // - PG fallback stays strictly single-use (INSERT / PK-conflict = replay). the multi-use window    - \\
  // - lives only in Redis; during a Redis outage heartbeat reverts to single-use (a few more false   - \\
  // - 'replay' kicks on an already-degraded path, acceptable vs. a PG schema change for a fallback).  - \\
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
