import { get_redis }                       from '@core/cache/redis'
import type { debug_record, debug_domain } from './debug_types'

// - redis store for debug/activity events. niru pola core/cache/exec_log.ts: capped rolling lists    - \\
// - (LPUSH + LTRIM), fire-and-forget write, null-safe when Redis absent. dua list: satu unified       - \\
// - (semua domain) + satu per-domain buat filter cepet. plus pub/sub buat operator dashboard nanti.    - \\

const __EVENTS_KEY = 'dbglog:events'               // - unified capped list (semua domain)             - \\
const __CAP        = 2000                          // - entries kept in the unified list                - \\
const __DOMAIN_CAP = 1000                          // - entries kept per-domain                         - \\
export const __DEBUG_LOG_CHANNEL = 'dbglog:new'    // - pub/sub channel (tagged kind:'debug')           - \\

function __domain_key(domain: debug_domain): string {

  return `dbglog:${domain}`

}

/**
 * @description append one debug record to the unified + per-domain capped lists and live-push it.
 *   fire-and-forget: returns immediately, never blocks the request path, no-ops without Redis.
 * @param {debug_record} record
 * @returns {void}
 */
export function write_debug_record(record: debug_record): void {

  const __redis = get_redis()
  if (!__redis) return

  const __payload = JSON.stringify(record)

  void (async () => {
    try {
      await __redis.lpush(__EVENTS_KEY, __payload)
      await __redis.ltrim(__EVENTS_KEY, 0, __CAP - 1)
      await __redis.lpush(__domain_key(record.domain), __payload)
      await __redis.ltrim(__domain_key(record.domain), 0, __DOMAIN_CAP - 1)
      await __redis.publish(__DEBUG_LOG_CHANNEL, JSON.stringify({ kind: 'debug', record }))
    } catch {
      // - non-fatal: a logging write must never affect the request path. - \\
    }
  })()

}

/**
 * @description read recent debug records, newest-first. optionally scoped to one domain. returns []
 *   when Redis is unavailable. (no consumer yet — symmetry with the write path / operator UI seam.)
 * @param {object} [opts]
 * @param {debug_domain} [opts.domain] - read the per-domain list instead of the unified one
 * @param {number} [opts.limit] - max entries to return
 * @returns {Promise<debug_record[]>}
 */
export async function read_debug_events(opts?: { domain?: debug_domain, limit?: number }): Promise<debug_record[]> {

  const __redis = get_redis()
  if (!__redis) return []

  const __key   = opts?.domain ? __domain_key(opts.domain) : __EVENTS_KEY
  const __cap   = opts?.domain ? __DOMAIN_CAP : __CAP
  const __limit = Math.max(1, Math.min(opts?.limit ?? __cap, __cap))

  const __raw = await __redis.lrange(__key, 0, __limit - 1).catch(() => [] as string[])
  const __out: debug_record[] = []
  for (const __s of __raw) {
    try { __out.push(JSON.parse(__s) as debug_record) } catch { /* skip corrupt - \\ */ }
  }
  return __out

}
