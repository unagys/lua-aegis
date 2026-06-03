import IORedis, { type Redis } from 'ioredis'

// - Redis client foundation. lazy-init singleton, graceful degradation when REDIS_URL is unset    - \\
// - (falls back to Postgres on every consumer site — see e.g. core/security/nonce_store.ts).      - \\
// -                                                                                                - \\
// - DESIGN GOAL: lo HARUS bisa run the whole app without Redis configured (dev / fresh deploy /    - \\
// - Redis outage). every consumer must be resilient: if `get_redis()` returns null, take the slow   - \\
// - path (PG) — never error out.                                                                    - \\
// -                                                                                                  - \\
// - Connection details:                                                                              - \\
// -   REDIS_URL = redis://[:password@]host:port[/db]    e.g. redis://localhost:6379                  - \\
// -   REDIS_URL = rediss://[user:pass@]host:port        for TLS-wrapped (Upstash etc.)                 - \\
// -                                                                                                    - \\
// - State semantics:                                                                                   - \\
// -   __client = null + __initialized = false  → never tried yet                                       - \\
// -   __client = null + __initialized = true   → Redis disabled or init failed; degrade               - \\
// -   __client = <Redis>                       → live connection (or reconnecting)                     - \\

let __client     : Redis | null = null
let __initialized: boolean       = false

/**
 * @description return the shared Redis client, or null if Redis is disabled / failed to init.
 *   never throws. lazy connect on first call. handlers calling this MUST check for null and
 *   fall back to PG / in-memory paths.
 * @returns {Redis | null}
 */
export function get_redis(): Redis | null {

  if (__initialized) return __client

  __initialized = true
  const url = process.env.REDIS_URL?.trim()
  if (!url) {
    console.log('[ - REDIS - ] REDIS_URL not set; running without Redis (PG fallback active)')
    return null
  }

  try {
    __client = new IORedis(url, {
      // - retry connection forever but with jitter so reconnects don't all hit at once.            - \\
      // - max 5 retries per command before failing — keeps requests from hanging on a dead Redis.  - \\
      maxRetriesPerRequest: 5,
      enableReadyCheck    : true,
      lazyConnect         : false,
      retryStrategy       : (times) => Math.min(times * 100 + Math.random() * 100, 3000),
    })
    __client.on('error', (err) => {
      console.log('[ - REDIS - ] connection error:', err.message)
    })
    __client.on('ready', () => {
      console.log('[ - REDIS - ] connected')
    })
    return __client
  } catch (e) {
    console.log('[ - REDIS - ] init failed:', (e as Error).message)
    __client = null
    return null
  }

}

let __subscriber     : Redis | null = null
let __sub_initialized: boolean       = false

/**
 * @description return a DEDICATED subscriber connection (ioredis puts a connection into subscriber
 *   mode on subscribe(), after which it can't run normal commands — so the command singleton from
 *   get_redis() can't be reused). lazy, null-safe: null when Redis is disabled. used by the custom
 *   server's operator exec-log channel.
 * @returns {Redis | null}
 */
export function get_redis_subscriber(): Redis | null {

  if (__sub_initialized) return __subscriber

  __sub_initialized = true
  const __base = get_redis()
  if (!__base) return null

  try {
    __subscriber = __base.duplicate()
    __subscriber.on('error', (err) => console.log('[ - REDIS - ] subscriber error:', err.message))
    return __subscriber
  } catch (e) {
    console.log('[ - REDIS - ] subscriber init failed:', (e as Error).message)
    __subscriber = null
    return null
  }

}

/**
 * @description close the Redis client. used by tests + process shutdown hooks. safe to call when
 *   client is already null / disconnected.
 * @returns {Promise<void>}
 */
export async function close_redis(): Promise<void> {

  if (__subscriber) {
    try { await __subscriber.quit() } catch { /* swallow */ }
    __subscriber      = null
    __sub_initialized = false
  }
  if (!__client) return
  try { await __client.quit() } catch { /* swallow — best-effort */ }
  __client      = null
  __initialized = false

}
