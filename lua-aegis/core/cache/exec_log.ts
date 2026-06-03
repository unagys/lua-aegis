import { get_redis } from '@core/cache/redis'

// - executor-fingerprint execution log. a capped rolling log of every /v9/auth_init attempt        - \\
// - (success + failure), grouped by the executor's `<name>-fingerprint` header, for the operator   - \\
// - dashboard at /sync/executor-fingerprinting/logs. Redis-only (no Supabase) so it's cheap;        - \\
// - survives restart when REDIS_URL points at a persistent Redis. fire-and-forget on write, null-   - \\
// - safe when Redis is absent (mirrors core/cache/loader_src_cache.ts).                              - \\

// - one logged execution attempt. ip/hwid are HASHES (never raw) — same privacy posture as the rest - \\
// - of the auth pipeline. code/reason only populated on failure.                                     - \\
export interface exec_log_entry {
  ts             : number                         // - unix ms                                          - \\
  executor       : string                         // - header name, e.g. 'madium-fingerprint' / 'no-fingerprint' - \\
  outcome        : 'ok' | 'fail'
  code          ?: string                         // - audit reason label on failure (e.g. 'outdated_loader') - \\
  reason        ?: string                         // - human detail / user-facing message               - \\
  hwid_hash     ?: string
  script_id     ?: string
  discord_id    ?: string | null
  script_name   ?: string
  unregistered_header?: string
  ip_hash       ?: string
  loader_version?: number
}

// - mutable per-request context the auth_init controller fills as it resolves identity, then passes  - \\
// - via v9_parse_opts.exec_ctx. the shared kick helpers read it to emit a failure entry; success     - \\
// - sites call record_ok directly. all fields except `executor` are best-effort (may be unset on     - \\
// - early failures before identity is known).                                                        - \\
export interface exec_log_ctx {
  executor       : string | null                  // - resolved header name; null → 'no-fingerprint'    - \\
  hwid_hash     ?: string
  script_id     ?: string
  discord_id    ?: string | null
  script_name   ?: string
  unregistered_header?: string
  ip_hash       ?: string
  loader_version?: number
}

const __CAP         = 1000                         // - entries kept per executor (rolling)              - \\
const __HEADERS_KEY = 'execlog:headers'            // - SET of known executor keys                       - \\
export const __EXEC_LOG_CHANNEL = 'execlog:new'    // - pub/sub channel for live operator-dashboard push - \\

function __key(executor: string): string {

  return `execlog:${executor}`

}

function __norm(executor: string | null | undefined): string {

  const __e = (executor ?? '').trim().toLowerCase()
  return __e.length > 0 ? __e : 'no-fingerprint'

}

/**
 * @description append one execution-attempt entry to its executor's capped Redis list. fire-and-
 *   forget: returns immediately, never blocks the auth path, no-ops when Redis is unavailable.
 * @param {exec_log_entry} entry
 * @returns {void}
 */
export function record(entry: exec_log_entry): void {

  const __redis = get_redis()
  if (!__redis) return

  const __executor = __norm(entry.executor)
  const __payload  = JSON.stringify({ ...entry, executor: __executor })

  void (async () => {
    try {
      await __redis.lpush(__key(__executor), __payload)
      await __redis.ltrim(__key(__executor), 0, __CAP - 1)
      await __redis.sadd(__HEADERS_KEY, __executor)
      // - live push to the operator dashboard WS (separate subscriber connection in server.ts). - \\
      await __redis.publish(__EXEC_LOG_CHANNEL, __payload)
    } catch {
      // - non-fatal: a logging write must never affect auth. - \\
    }
  })()

}

/**
 * @description emit a successful /init execution from a controller context.
 * @param {exec_log_ctx} ctx
 * @returns {void}
 */
export function record_ok(ctx: exec_log_ctx): void {

  record({
    ts            : Date.now(),
    executor      : __norm(ctx.executor),
    outcome       : 'ok',
    hwid_hash     : ctx.hwid_hash,    script_id     : ctx.script_id,
    discord_id    : ctx.discord_id,
    script_name   : ctx.script_name,
    unregistered_header: ctx.unregistered_header,
    ip_hash       : ctx.ip_hash,
    loader_version: ctx.loader_version,
  })

}

/**
 * @description emit a failed /init execution with its error code + optional human reason.
 * @param {exec_log_ctx} ctx
 * @param {string} code - audit reason label
 * @param {string} [reason] - human detail
 * @returns {void}
 */
export function record_fail(ctx: exec_log_ctx, code: string, reason?: string): void {

  record({
    ts            : Date.now(),
    executor      : __norm(ctx.executor),
    outcome       : 'fail',
    code,
    reason,
    hwid_hash     : ctx.hwid_hash,    script_id     : ctx.script_id,
    discord_id    : ctx.discord_id,
    script_name   : ctx.script_name,
    unregistered_header: ctx.unregistered_header,
    ip_hash       : ctx.ip_hash,
    loader_version: ctx.loader_version,
  })

}

/**
 * @description read every executor's recent entries, grouped by executor key. newest-first within
 *   each group (LPUSH order). returns {} when Redis is unavailable.
 * @returns {Promise<Record<string, exec_log_entry[]>>}
 */
export async function read_grouped(): Promise<Record<string, exec_log_entry[]>> {

  const __redis = get_redis()
  if (!__redis) return {}

  const __headers = await __redis.smembers(__HEADERS_KEY).catch(() => [] as string[])
  const __out: Record<string, exec_log_entry[]> = {}

  await Promise.all(__headers.map(async __h => {
    const __raw = await __redis.lrange(__key(__h), 0, __CAP - 1).catch(() => [] as string[])
    const __entries: exec_log_entry[] = []
    for (const __s of __raw) {
      try { __entries.push(JSON.parse(__s) as exec_log_entry) } catch { /* skip corrupt - \\ */ }
    }
    __out[__h] = __entries
  }))

  return __out

}
