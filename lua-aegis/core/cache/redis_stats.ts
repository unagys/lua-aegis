import { get_redis }      from '@core/cache/redis'
import type { session_row } from '@/models/db'

// - operator-dashboard Redis observability. two reads:                                              - \\
// -   redis_memory_stats()  → cheap INFO/CONFIG/DBSIZE snapshot (memory, keys, eviction, persistence) - \\
// -   redis_session_stats() → SCAN sess:row:* + bucket every live session (active/preauth/kick/...).   - \\
// - both null-safe + best-effort: Redis off or a thrown call returns a zeroed shape, never throws.     - \\

const __session_pattern     = 'sess:row:*'
const __session_scan_cap    = 20_000   // - hard ceiling on keys scanned so a huge keyspace can't stall the request - \\
const __session_sample_cap  = 250      // - capped live-session list for the debug table                            - \\
const __project_cap         = 50       // - top-N projects by session count                                          - \\

export interface redis_health_stats {
  enabled          : boolean
  status           : string   // - 'ok' | 'error' | 'disabled' - \\
  latency_ms       : number
  version          : string
  uptime_s         : number
  used_memory_mb   : number
  peak_memory_mb   : number
  max_memory_mb    : number   // - 0 = no ceiling - \\
  fragmentation    : number
  keys             : number   // - DBSIZE (all namespaces) - \\
  eviction_policy  : string
  aof_enabled      : boolean
  rdb_last_save_s  : number
  connected_clients: number
  ops_per_sec      : number
  evicted_keys     : number   // - >0 = memory pressure forced eviction - \\
  expired_keys     : number   // - TTL-driven purges (the healthy kind) - \\
  keyspace_hits    : number
  keyspace_misses  : number
}

// - privacy: NO username / IP / key — only opaque operational fields (8-char session prefix, executor - \\
// - name, protocol, transport, timing, project prefix). nothing here identifies a person.             - \\
export interface redis_session_sample {
  session_id  : string        // - 8-char prefix only - \\
  executor    : string | null
  protocol    : string | null
  started     : boolean
  ws          : boolean       // - heartbeating over WebSocket (else HTTP) - \\
  expires_in_s: number
  project_id  : string | null
  kick_pending: boolean
}

export interface redis_session_stats_result {
  scanned          : number
  truncated        : boolean
  active           : number   // - started && not expired - \\
  preauth          : number   // - created at /init, not yet /start (unauth) - \\
  expired_lingering: number   // - past expires_at but still cached (TTL should evict; ~0) - \\
  kick_pending     : number   // - metadata.kick_at reached - \\
  expiring_soon    : number   // - expires within 30s - \\
  ws_active        : number   // - started + heartbeating over WebSocket - \\
  http_active      : number   // - started + heartbeating over HTTP (no live socket) - \\
  v8               : number
  v9               : number
  by_project       : { project_id: string; active: number; preauth: number }[]
  ws_sample        : redis_session_sample[]
  http_sample      : redis_session_sample[]
}

const __empty_health: redis_health_stats = {
  enabled          : false,
  status           : 'disabled',
  latency_ms       : -1,
  version          : '',
  uptime_s         : 0,
  used_memory_mb   : 0,
  peak_memory_mb   : 0,
  max_memory_mb    : 0,
  fragmentation    : 0,
  keys             : 0,
  eviction_policy  : '',
  aof_enabled      : false,
  rdb_last_save_s  : 0,
  connected_clients: 0,
  ops_per_sec      : 0,
  evicted_keys     : 0,
  expired_keys     : 0,
  keyspace_hits    : 0,
  keyspace_misses  : 0,
}

const __empty_sessions: redis_session_stats_result = {
  scanned: 0, truncated: false, active: 0, preauth: 0, expired_lingering: 0,
  kick_pending: 0, expiring_soon: 0, ws_active: 0, http_active: 0, v8: 0, v9: 0, by_project: [], ws_sample: [], http_sample: [],
}

// - parse INFO output ("key:value\r\n", section headers start with '#') into a flat map. - \\
function __parse_info(raw: string): Record<string, string> {

  const __out: Record<string, string> = {}
  for (const __line of raw.split('\n')) {
    const __l = __line.trim()
    if (!__l || __l.startsWith('#')) continue
    const __i = __l.indexOf(':')
    if (__i === -1) continue
    __out[__l.slice(0, __i)] = __l.slice(__i + 1)
  }
  return __out

}

const __num = (s: string | undefined): number => {

  const __n = Number(s)
  return Number.isFinite(__n) ? __n : 0

}

const __mb = (bytes: number): number => Math.round((bytes / 1_048_576) * 10) / 10

/**
 * @description cheap Redis health snapshot for the operator dashboard — one INFO call + maxmemory-policy
 *   + DBSIZE. surfaces memory (used/peak/max), key count, eviction policy, AOF/RDB persistence, and
 *   evicted/expired counters so the operator can see at a glance whether Redis is purging (and why).
 * @returns {Promise<redis_health_stats>} zeroed shape when Redis is disabled or a call throws.
 */
export async function redis_memory_stats(): Promise<redis_health_stats> {

  const redis = get_redis()
  if (!redis) return { ...__empty_health }

  try {
    const __t0       = Date.now()
    const __info_raw = await redis.info()
    const __latency  = Date.now() - __t0
    const __info     = __parse_info(__info_raw)

    const __policy_raw = (await redis.config('GET', 'maxmemory-policy')) as unknown as string[]
    const __policy     = Array.isArray(__policy_raw) ? (__policy_raw[1] ?? '') : ''
    const __keys       = await redis.dbsize().catch(() => 0)

    return {
      enabled          : true,
      status           : 'ok',
      latency_ms       : __latency,
      version          : __info['redis_version'] ?? '',
      uptime_s         : __num(__info['uptime_in_seconds']),
      used_memory_mb   : __mb(__num(__info['used_memory'])),
      peak_memory_mb   : __mb(__num(__info['used_memory_peak'])),
      max_memory_mb    : __mb(__num(__info['maxmemory'])),
      fragmentation    : __num(__info['mem_fragmentation_ratio']),
      keys             : __keys,
      eviction_policy  : __policy,
      aof_enabled      : __info['aof_enabled'] === '1',
      rdb_last_save_s  : __num(__info['rdb_last_save_time']),
      connected_clients: __num(__info['connected_clients']),
      ops_per_sec      : __num(__info['instantaneous_ops_per_sec']),
      evicted_keys     : __num(__info['evicted_keys']),
      expired_keys     : __num(__info['expired_keys']),
      keyspace_hits    : __num(__info['keyspace_hits']),
      keyspace_misses  : __num(__info['keyspace_misses']),
    }
  } catch {
    return { ...__empty_health, enabled: true, status: 'error' }
  }

}

/**
 * @description SCAN every cached session (sess:row:*) and bucket it by lifecycle state for the operator
 *   Redis tab. categories: active (started + alive), preauth (created at /init, not yet /start), kick-
 *   pending (metadata.kick_at reached), expiring-soon (<30s), plus a per-project breakdown and a capped
 *   live-session sample for the debug table. SCAN is non-blocking; values pulled via batched MGET.
 * @param {number} now_s - current unix seconds (passed in so the caller controls the clock).
 * @param {Set<string>} ws_ids - session_ids with a live WebSocket (splits WS- vs HTTP-heartbeat).
 * @returns {Promise<redis_session_stats_result>} zeroed shape when Redis is disabled or a call throws.
 */
export async function redis_session_stats(now_s: number, ws_ids: Set<string>): Promise<redis_session_stats_result> {

  const redis = get_redis()
  if (!redis) return { ...__empty_sessions }

  try {
    const __keys: string[] = []
    let   __cursor = '0'
    do {
      const [__next, __batch] = (await redis.scan(__cursor, 'MATCH', __session_pattern, 'COUNT', 300)) as [string, string[]]
      __cursor = __next
      for (const __k of __batch) __keys.push(__k)
      if (__keys.length >= __session_scan_cap) break
    } while (__cursor !== '0')
    const __truncated = __cursor !== '0'

    const __rows: session_row[] = []
    for (let __i = 0; __i < __keys.length; __i += 300) {
      const __vals = await redis.mget(...__keys.slice(__i, __i + 300))
      for (const __v of __vals) {
        if (!__v) continue
        try { __rows.push(JSON.parse(__v) as session_row) } catch { /* skip corrupt - \\ */ }
      }
    }

    const __now_ms     = now_s * 1000
    const __by_project = new Map<string, { active: number; preauth: number }>()
    const __ws_samples  : redis_session_sample[] = []
    const __http_samples: redis_session_sample[] = []
    let __active = 0, __preauth = 0, __expired = 0, __kick = 0, __soon = 0, __v8 = 0, __v9 = 0
    let __ws_active = 0, __http_active = 0

    for (const __r of __rows) {
      if (__r.expires_at <= now_s) { __expired++; continue }

      const __meta    = (__r.metadata ?? {}) as Record<string, unknown>
      const __kick_at = typeof __meta.kick_at === 'number' ? __meta.kick_at : null
      const __is_kick = __kick_at != null && __kick_at <= __now_ms
      const __on_ws   = ws_ids.has(__r.session_id)

      if (__r.started) {
        __active++
        if (__on_ws) __ws_active++; else __http_active++
      } else __preauth++
      if (__is_kick)                       __kick++
      if (__r.expires_at - now_s <= 30)    __soon++
      if (__r.protocol_version === 'v8')   __v8++
      else if (__r.protocol_version === 'v9') __v9++

      const __pid = __r.project_id ?? 'unknown'
      const __pp  = __by_project.get(__pid) ?? { active: 0, preauth: 0 }
      if (__r.started) __pp.active++; else __pp.preauth++
      __by_project.set(__pid, __pp)

      // - only started sessions heartbeat; bucket each into its transport so the (few) WS sessions are - \\
      // - sampled independently of the HTTP flood. - \\
      if (__r.started) {
        const __row: redis_session_sample = {
          session_id  : __r.session_id.slice(0, 8),
          executor    : __r.bound_executor ?? null,
          protocol    : __r.protocol_version ?? null,
          started     : true,
          ws          : __on_ws,
          expires_in_s: __r.expires_at - now_s,
          project_id  : __r.project_id ?? null,
          kick_pending: __is_kick,
        }
        if (__on_ws) __ws_samples.push(__row); else __http_samples.push(__row)
      }
    }

    // - closest-to-expiry first WITHIN each transport — a flood of HTTP sessions can no longer push the - \\
    // - handful of WebSocket sessions out of the capped list (they sit far from expiry after each ping). - \\
    __ws_samples.sort((a, b) => a.expires_in_s - b.expires_in_s)
    __http_samples.sort((a, b) => a.expires_in_s - b.expires_in_s)

    const __by_project_arr = [...__by_project.entries()]
      .map(([project_id, v]) => ({ project_id, active: v.active, preauth: v.preauth }))
      .sort((a, b) => (b.active + b.preauth) - (a.active + a.preauth))
      .slice(0, __project_cap)

    return {
      scanned          : __rows.length,
      truncated        : __truncated,
      active           : __active,
      preauth          : __preauth,
      expired_lingering: __expired,
      kick_pending     : __kick,
      expiring_soon    : __soon,
      ws_active        : __ws_active,
      http_active      : __http_active,
      v8               : __v8,
      v9               : __v9,
      by_project       : __by_project_arr,
      ws_sample        : __ws_samples.slice(0, __session_sample_cap),
      http_sample      : __http_samples.slice(0, __session_sample_cap),
    }
  } catch {
    return { ...__empty_sessions }
  }

}

const __keyspace_scan_cap  = 50_000   // - hard ceiling on a full-keyspace scan - \\
const __bytes_measure_cap  = 10_000   // - cap on MEMORY USAGE probes (keeps the per-key sizing cheap) - \\

export interface redis_keyspace_bucket {
  namespace: string
  count    : number
  bytes    : number   // - summed MEMORY USAGE of the keys in this namespace - \\
}

export interface redis_keyspace_result {
  total      : number
  total_bytes: number
  scanned    : number
  truncated  : boolean
  buckets    : redis_keyspace_bucket[]
}

const __empty_keyspace: redis_keyspace_result = { total: 0, total_bytes: 0, scanned: 0, truncated: false, buckets: [] }

// - group a key into a readable namespace: 3+ segments → first two ("sess:row", "nonce:heartbeat"),  - \\
// - otherwise the first segment ("execlog", "rl"). gives a clean "what's filling Redis" breakdown.    - \\
function __namespace_of(key: string): string {

  const __parts = key.split(':')
  if (__parts.length >= 3) return `${__parts[0]}:${__parts[1]}`
  return __parts[0] ?? key

}

/**
 * @description bounded full-keyspace SCAN bucketed by namespace prefix — shows the operator which key
 *   families (sessions / nonces / exec-logs / rate-limits / ...) are consuming Redis. non-blocking; the
 *   scan is capped so a huge keyspace can't stall the request.
 * @returns {Promise<redis_keyspace_result>} zeroed shape when Redis is disabled or a call throws.
 */
export async function redis_keyspace_stats(): Promise<redis_keyspace_result> {

  const redis = get_redis()
  if (!redis) return { ...__empty_keyspace }

  try {
    const __counts = new Map<string, { count: number; bytes: number }>()
    const __keys   : string[] = []
    let   __cursor  = '0'
    let   __scanned = 0
    do {
      const [__next, __batch] = (await redis.scan(__cursor, 'MATCH', '*', 'COUNT', 500)) as [string, string[]]
      __cursor = __next
      for (const __k of __batch) {
        __scanned++
        __keys.push(__k)
        const __ns = __namespace_of(__k)
        const __c  = __counts.get(__ns) ?? { count: 0, bytes: 0 }
        __c.count++
        __counts.set(__ns, __c)
      }
      if (__scanned >= __keyspace_scan_cap) break
    } while (__cursor !== '0')

    // - per-key memory via pipelined MEMORY USAGE (capped). best-effort: keys that error / return null - \\
    // - just don't contribute bytes. summed back into each key's namespace bucket.                      - \\
    const __measure = __keys.slice(0, __bytes_measure_cap)
    for (let __i = 0; __i < __measure.length; __i += 500) {
      const __chunk = __measure.slice(__i, __i + 500)
      const __pipe  = redis.pipeline()
      for (const __k of __chunk) __pipe.call('MEMORY', 'USAGE', __k)
      const __res = await __pipe.exec()
      if (!__res) continue
      for (let __j = 0; __j < __chunk.length; __j++) {
        const __bytes = Number(__res[__j]?.[1] ?? 0)
        if (!Number.isFinite(__bytes) || __bytes <= 0) continue
        const __c = __counts.get(__namespace_of(__chunk[__j]))
        if (__c) __c.bytes += __bytes
      }
    }

    const __buckets = [...__counts.entries()]
      .map(([namespace, v]) => ({ namespace, count: v.count, bytes: v.bytes }))
      .sort((a, b) => b.bytes - a.bytes || b.count - a.count)

    return {
      total      : __buckets.reduce((__a, __b) => __a + __b.count, 0),
      total_bytes: __buckets.reduce((__a, __b) => __a + __b.bytes, 0),
      scanned    : __scanned,
      truncated  : __cursor !== '0',
      buckets    : __buckets,
    }
  } catch {
    return { ...__empty_keyspace }
  }

}
