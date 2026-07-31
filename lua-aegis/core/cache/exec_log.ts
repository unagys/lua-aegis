import { get_redis }         from '@core/cache/redis'
import * as dbg_cache        from '@core/cache/loader_debug_cache'
import { __auth_uuid_re }    from '@/lib/constants'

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
const __ERRLOG_KEY  = 'errlog:loader'              // - capped list of ALL v9 loader failures/kicks      - \\
const __KICKLOG_KEY = 'kicklog:loader'             // - capped list of REAL Aegis kick-card messages     - \\
export const __EXEC_LOG_CHANNEL = 'execlog:new'    // - pub/sub channel (tagged kind: exec|error|kick)   - \\

// - the rolling lists above evict at __CAP, so they can never answer "how many today". the tallies    - \\
// - below are plain per-WIB-day counters: every event increments one, nothing is ever evicted, so the - \\
// - daily report prints exact totals instead of a capped lower bound.                                 - \\
const __TALLY_TTL_S = 45 * 24 * 60 * 60            // - 45 days of daily counters, then self-expire      - \\
const __TALLY_FIELD_MAX = 64                       // - max field length; labels come from client headers - \\
const __TALLY_CARD_MAX  = 400                      // - max distinct fields per bucket per day            - \\
// - max distinct scripts that may open per-script buckets in one day. the field cap above bounds a       - \\
// - single hash; this bounds how many hashes exist, because the script id is taken from the request      - \\
// - body BEFORE it is verified — a uuid-shaped id an attacker invents must not mint keys forever.         - \\
const __TALLY_SCRIPT_MAX = 1000

function __tally_key(day: string, bucket: string): string {

  return `tally:${day}:${bucket}`

}

// - bucket prefix for one script's daily counters. same tally namespace as the global buckets, so the - \\
// - 45-day TTL and the cardinality cap in __bump apply unchanged.                                     - \\
function __script_bucket(script_id: string): string {

  return `s:${script_id}`

}

/**
 * @description bump one script's daily counters, but only for scripts already admitted to today's
 *   bounded registry (or while the registry still has room). fire-and-forget, no-ops without Redis.
 * @param {string} day - WIB `YYYY-MM-DD`.
 * @param {string} script_id - uuid-shaped script id (caller validates the shape).
 * @param {[string, string][]} pairs - `[bucket_suffix, field]` tuples to increment by one.
 * @returns {void}
 */
function __bump_script(day: string, script_id: string, pairs: [string, string][]): void {

  const __redis = get_redis()
  if (!__redis) return

  void (async () => {
    try {
      const __registry = __tally_key(day, 'sset')
      if (!(await __redis.sismember(__registry, script_id))) {
        if ((await __redis.scard(__registry)) >= __TALLY_SCRIPT_MAX) return
        await __redis.sadd(__registry, script_id)
        await __redis.expire(__registry, __TALLY_TTL_S)
      }
      for (const [__suffix, __field] of pairs) {
        __bump(day, `${__script_bucket(script_id)}:${__suffix}`, __field)
      }
    } catch {
      // - non-fatal: a counter write must never affect the auth path. - \\
    }
  })()

}

/**
 * @description increment one field of one daily tally bucket. fire-and-forget, no-ops without Redis.
 * @param {string} day - WIB `YYYY-MM-DD`.
 * @param {string} bucket - tally bucket name.
 * @param {string} field - hash field to bump.
 * @param {number} [by] - increment, defaults to 1.
 * @returns {void}
 */
function __bump(day: string, bucket: string, field: string, by = 1): void {

  const __redis = get_redis()
  if (!__redis) return

  // - executor names and audit labels partly come from a client header, so an attacker could otherwise - \\
  // - mint unlimited distinct fields. truncate the label and fold anything past the cardinality cap    - \\
  // - into a single 'other' bucket: the totals stay exact, the memory stays bounded.                   - \\
  const __field = (field || 'unknown').slice(0, __TALLY_FIELD_MAX)

  void (async () => {
    try {
      const __k = __tally_key(day, bucket)
      let __target = __field
      if (!(await __redis.hexists(__k, __field)) && (await __redis.hlen(__k)) >= __TALLY_CARD_MAX) {
        __target = 'other'
      }
      await __redis.hincrby(__k, __target, by)
      await __redis.expire(__k, __TALLY_TTL_S)
    } catch {
      // - non-fatal: a counter write must never affect the auth path. - \\
    }
  })()

}

/**
 * @description read one daily tally bucket as a plain field -> count map. {} without Redis.
 * @param {string} day - WIB `YYYY-MM-DD`.
 * @param {string} bucket - tally bucket name.
 * @returns {Promise<Record<string, number>>}
 */
async function __read_tally(day: string, bucket: string): Promise<Record<string, number>> {

  const __redis = get_redis()
  if (!__redis) return {}

  const __raw = await __redis.hgetall(__tally_key(day, bucket)).catch(() => ({} as Record<string, string>))
  const __out: Record<string, number> = {}
  for (const [__field, __value] of Object.entries(__raw)) {
    const __n = parseInt(__value, 10)
    if (Number.isFinite(__n)) __out[__field] = __n
  }
  return __out

}

// - every uncapped counter the daily report reads. each map is field -> count for one WIB day. - \\
export interface daily_tally {
  exec_ok      : Record<string, number>            // - executor -> successful /init                     - \\
  exec_fail    : Record<string, number>            // - executor -> failed /init                         - \\
  fail_code    : Record<string, number>            // - failure code -> count                            - \\
  hour_ok      : Record<string, number>            // - WIB hour -> successful /init                     - \\
  hour_fail    : Record<string, number>            // - WIB hour -> failed /init                         - \\
  error_reason : Record<string, number>            // - v9 failure reason -> count                       - \\
  error_endpoint: Record<string, number>           // - v9 endpoint -> failure count                      - \\
  kick_reason  : Record<string, number>            // - kick reason -> count                             - \\
  kick_kind    : Record<string, number>            // - kick | tamper -> count                           - \\
  ws_event     : Record<string, number>            // - connect | disconnect | kick | reject -> count    - \\
  ws_reason    : Record<string, number>            // - WS close/reject reason -> count                  - \\
  ws_msg       : Record<string, number>            // - send | recv -> count                             - \\
  script       : Record<string, number>            // - script name -> executions                        - \\
  loader_version: Record<string, number>           // - loader version -> executions                     - \\
}

/**
 * @description every uncapped daily counter for one WIB day, read in one pass. all-empty maps when
 *   Redis is unavailable, so the report degrades to the capped logs instead of failing.
 * @param {string} day - WIB `YYYY-MM-DD`.
 * @returns {Promise<daily_tally>}
 */
export async function read_daily_tally(day: string): Promise<daily_tally> {

  const __buckets = ['exec', 'execfail', 'code', 'hour', 'failhour', 'err', 'errep', 'kick',
                     'kickkind', 'ws', 'wsreason', 'wsmsg', 'script', 'lver'] as const
  const __maps = await Promise.all(__buckets.map(__b => __read_tally(day, __b)))

  return {
    exec_ok       : __maps[0],
    exec_fail     : __maps[1],
    fail_code     : __maps[2],
    hour_ok       : __maps[3],
    hour_fail     : __maps[4],
    error_reason  : __maps[5],
    error_endpoint: __maps[6],
    kick_reason   : __maps[7],
    kick_kind     : __maps[8],
    ws_event      : __maps[9],
    ws_reason     : __maps[10],
    ws_msg        : __maps[11],
    script        : __maps[12],
    loader_version: __maps[13],
  }

}

// - one script's rolled-up counters over a day window. `codes` is the failure funnel (fail code -> - \\
// - count), `executors` every executor that attempted a run, ok/fail the success-rate numerator.    - \\
export interface script_tally {
  ok       : number
  fail     : number
  codes    : Record<string, number>
  executors: Record<string, number>
}

// - the same counters for a single WIB day, so a caller can plot a per-day series instead of a total. - \\
export interface script_tally_day extends script_tally {
  day: string
}

/**
 * @description read one script's counters for each of the last `days` WIB days, oldest first. empty
 *   maps per day when Redis is unavailable or the window predates the per-script counters, so a caller
 *   renders an empty state instead of failing. never touches Postgres.
 * @param {string} script_id - script uuid; anything not uuid-shaped yields an empty series.
 * @param {number} days - window size in WIB days, including today. clamped to 1-45 (the tally TTL).
 * @returns {Promise<script_tally_day[]>}
 */
export async function read_script_tally_days(script_id: string, days: number): Promise<script_tally_day[]> {

  const __window = Math.min(Math.max(Math.trunc(days), 1), 45)
  if (!__auth_uuid_re.test(script_id)) return []

  const __bucket = __script_bucket(script_id.toLowerCase())
  const __days: string[] = []
  for (let __i = __window - 1; __i >= 0; __i--) {
    __days.push(dbg_cache.wib_day(new Date(Date.now() - __i * 24 * 60 * 60 * 1000)))
  }

  const __reads = await Promise.all(__days.flatMap(__day => [
    __read_tally(__day, `${__bucket}:exec`),
    __read_tally(__day, `${__bucket}:code`),
    __read_tally(__day, `${__bucket}:xbe`),
  ]))

  return __days.map((__day, __i) => {
    const __exec = __reads[__i * 3]
    return {
      day      : __day,
      ok       : __exec.ok   ?? 0,
      fail     : __exec.fail ?? 0,
      codes    : __reads[__i * 3 + 1],
      executors: __reads[__i * 3 + 2],
    }
  })

}

/**
 * @description sum one script's daily counters across the window. thin wrapper over
 *   read_script_tally_days so the totals and the per-day series can never disagree.
 * @param {string} script_id
 * @param {number} days - window size in WIB days, including today.
 * @returns {Promise<script_tally>}
 */
export async function read_script_tally(script_id: string, days: number): Promise<script_tally> {

  const __out: script_tally = { ok: 0, fail: 0, codes: {}, executors: {} }
  const __merge = (into: Record<string, number>, from: Record<string, number>): void => {
    for (const [__field, __count] of Object.entries(from)) into[__field] = (into[__field] ?? 0) + __count
  }

  for (const __day of await read_script_tally_days(script_id, days)) {
    __out.ok   += __day.ok
    __out.fail += __day.fail
    __merge(__out.codes,     __day.codes)
    __merge(__out.executors, __day.executors)
  }

  return __out

}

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

  // - uncapped daily counters first: the rolling list below evicts, these never do. - \\
  const __at   = new Date(entry.ts)
  const __day  = dbg_cache.wib_day(__at)
  const __hour = String(dbg_cache.wib_hour(__at))
  __bump(__day, entry.outcome === 'fail' ? 'execfail' : 'exec', __executor)
  __bump(__day, entry.outcome === 'fail' ? 'failhour' : 'hour', __hour)
  if (entry.outcome === 'fail' && entry.code) __bump(__day, 'code', entry.code)
  if (entry.script_name) __bump(__day, 'script', entry.script_name)
  if (entry.loader_version != null) __bump(__day, 'lver', String(entry.loader_version))

  // - per-script mirror of the counters above, so the owner-facing script panel reads its own funnel    - \\
  // - straight from Redis instead of scanning raw activity. script_id comes off the request body before - \\
  // - the row is resolved: the uuid shape gate plus the bounded day registry in __bump_script are what   - \\
  // - stop a forged id from minting keys.                                                                - \\
  if (entry.script_id && __auth_uuid_re.test(entry.script_id)) {
    const __pairs: [string, string][] = [
      ['exec', entry.outcome === 'fail' ? 'fail' : 'ok'],
      ['xbe',  __executor],
    ]
    if (entry.outcome === 'fail' && entry.code) __pairs.push(['code', entry.code])
    __bump_script(__day, entry.script_id.toLowerCase(), __pairs)
  }

  void (async () => {
    try {
      await __redis.lpush(__key(__executor), __payload)
      await __redis.ltrim(__key(__executor), 0, __CAP - 1)
      await __redis.sadd(__HEADERS_KEY, __executor)
      // - live push to the operator dashboard WS — tagged so the page routes exec vs error. - \\
      await __redis.publish(__EXEC_LOG_CHANNEL, JSON.stringify({ kind: 'exec', entry: { ...entry, executor: __executor } }))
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

// !!! LOADER ERROR LOG — every v9 failure / kick across init / start / heartbeat / script_serve !!! \\
// - distinct from the per-executor exec log above: a flat, chronological list of EVERY auth failure   - \\
// - or kick the loader hit, captured at the shared v9 failure helpers. operator-only dashboard.        - \\

export interface loader_error_entry {
  ts          : number
  endpoint    : string                            // - 'v9.init' | 'v9.start' | 'v9.heartbeat' | 'v9.script_serve' - \\
  reason      : string                            // - audit reason / tamper label                       - \\
  ip_hash    ?: string
  hwid_hash  ?: string
  prev_hwid_hash?: string                         // - hwid mismatch: HWID bound BEFORE this attempt      - \\
  new_hwid_hash ?: string                         // - hwid mismatch: HWID presented in this attempt      - \\
  session_id ?: string
  key_prefix ?: string
  script_uuid?: string
  detail     ?: string                            // - user-facing kick message / ban reason             - \\
}

/**
 * @description append one loader failure/kick to the capped Redis list + live-push it (tagged 'error').
 *   fire-and-forget, null-safe — must never affect the auth path.
 * @param {Omit<loader_error_entry, 'ts'>} e
 * @returns {void}
 */
export function record_loader_error(e: Omit<loader_error_entry, 'ts'>): void {

  const __redis = get_redis()
  if (!__redis) return

  const __entry: loader_error_entry = { ts: Date.now(), ...e }
  const __payload = JSON.stringify(__entry)

  // - day-scoped hourly failure tally for the 08:00 report. the capped list above is chronological and - \\
  // - evicts, so it can't answer "how many failures on 2026-07-28" — this counter can.                 - \\
  dbg_cache.record_failure(new Date(__entry.ts))

  const __err_day = dbg_cache.wib_day(new Date(__entry.ts))
  __bump(__err_day, 'err', __entry.reason)
  __bump(__err_day, 'errep', __entry.endpoint)

  void (async () => {
    try {
      await __redis.lpush(__ERRLOG_KEY, __payload)
      await __redis.ltrim(__ERRLOG_KEY, 0, __CAP - 1)
      await __redis.publish(__EXEC_LOG_CHANNEL, JSON.stringify({ kind: 'error', entry: __entry }))
    } catch {
      // - non-fatal. - \\
    }
  })()

}

/**
 * @description read the recent loader failures/kicks, newest-first. [] when Redis is unavailable.
 * @returns {Promise<loader_error_entry[]>}
 */
export async function read_loader_errors(): Promise<loader_error_entry[]> {

  const __redis = get_redis()
  if (!__redis) return []

  const __raw = await __redis.lrange(__ERRLOG_KEY, 0, __CAP - 1).catch(() => [] as string[])
  const __out: loader_error_entry[] = []
  for (const __s of __raw) {
    try { __out.push(JSON.parse(__s) as loader_error_entry) } catch { /* skip corrupt - \\ */ }
  }
  return __out

}

// !!! LOADER KICK LOG — only REAL Aegis kick cards the player actually saw !!! \\
// - a stricter subset of the error log: ONLY entries that produced a user-facing `! <message>` kick    - \\
// - card generated by Lua Aegis itself (v9_user_kick + v9_tamper_kick). v9_unauthorized (generic opaque - \\
// - error) and customer-script errors (never reach the server) are intentionally excluded — this is the - \\
// - Accept only Lua Aegis loader errors. Message is the exact kick text shown to the player. - \\

export interface loader_kick_entry {
  ts          : number
  kind        : 'kick' | 'tamper'                 // - 'kick' = user_kick (key/hwid/expired) ; 'tamper' = tamper_kick + ban - \\
  message     : string                            // - exact kick-card text the player saw                - \\
  reason      : string                            // - raw code/label for the friendly chip               - \\
  endpoint    : string
  ip_hash    ?: string
  hwid_hash  ?: string
  prev_hwid_hash?: string                         // - hwid mismatch: HWID bound BEFORE this attempt      - \\
  new_hwid_hash ?: string                         // - hwid mismatch: HWID presented in this attempt      - \\
  session_id ?: string
  discord_id ?: string | null
  key_prefix ?: string
  script_uuid?: string
  detail     ?: string                            // - ban reason (tamper) / extra context                - \\
}

/**
 * @description append one genuine Aegis kick to the capped Redis list + live-push it (tagged 'kick').
 *   fire-and-forget, null-safe — must never affect the auth path.
 * @param {Omit<loader_kick_entry, 'ts'>} e
 * @returns {void}
 */
export function record_loader_kick(e: Omit<loader_kick_entry, 'ts'>): void {

  const __redis = get_redis()
  if (!__redis) return

  const __entry: loader_kick_entry = { ts: Date.now(), ...e }
  const __payload = JSON.stringify(__entry)

  const __kick_day = dbg_cache.wib_day(new Date(__entry.ts))
  __bump(__kick_day, 'kick', __entry.reason)
  __bump(__kick_day, 'kickkind', __entry.kind)

  void (async () => {
    try {
      await __redis.lpush(__KICKLOG_KEY, __payload)
      await __redis.ltrim(__KICKLOG_KEY, 0, __CAP - 1)
      await __redis.publish(__EXEC_LOG_CHANNEL, JSON.stringify({ kind: 'kick', entry: __entry }))
    } catch {
      // - non-fatal. - \\
    }
  })()

}

/**
 * @description read the recent Aegis kicks, newest-first. [] when Redis is unavailable.
 * @returns {Promise<loader_kick_entry[]>}
 */
export async function read_loader_kicks(): Promise<loader_kick_entry[]> {

  const __redis = get_redis()
  if (!__redis) return []

  const __raw = await __redis.lrange(__KICKLOG_KEY, 0, __CAP - 1).catch(() => [] as string[])
  const __out: loader_kick_entry[] = []
  for (const __s of __raw) {
    try { __out.push(JSON.parse(__s) as loader_kick_entry) } catch { /* skip corrupt - \\ */ }
  }
  return __out

}

// !!! GAME KICK LOG — kicks the customer SCRIPT itself issued, reported via the v9 heartbeat !!! \\
// - distinct from the loader kick log above (that is Lua Aegis's OWN auth kicks). these are the kicks - \\
// - the game / script produced (Player:Kick), batched onto the heartbeat envelope. per-script capped   - \\
// - list so the analytics "top kick messages" can aggregate them. the message is client-controlled, so - \\
// - it is length-capped on write and the list is bounded + TTL'd — no unbounded keyspace.               - \\

const __GKICK_CAP      = 500                        // - recent game kicks kept per script (rolling)      - \\
const __GKICK_TTL_S    = 45 * 24 * 60 * 60          // - self-expire after 45 days of silence             - \\
const __GKICK_MSG_MAX  = 300                        // - hard cap on the client-supplied kick text        - \\
const __GKICK_NAME_MAX = 120                        // - hard cap on the client-supplied place name       - \\
const __GKICK_CODE_MAX = 64

const __gkick_key = (script_id: string): string => `gkicklog:${script_id.toLowerCase()}`

export interface game_kick_entry {
  ts        : number                              // - unix ms - \\
  place_id  : number | null                       // - Roblox PlaceId the kick came from - \\
  place_name: string                              // - place name reported by the loader ('' when unknown) - \\
  message   : string                              // - the kick text the player saw (client-supplied) - \\
  error_code: string | null                       // - Roblox client error code, if any (e.g. '267') - \\
  kicked_by : 'client' | 'server'
}

/**
 * @description append one game-issued kick for a script to its capped Redis list. fire-and-forget and
 *   null-safe — a reporting failure must never affect the heartbeat. everything client-supplied is
 *   length-capped because the message + place name are attacker-controllable.
 * @param {string} script_id - uuid-shaped script id (gated here).
 * @param {Omit<game_kick_entry, 'ts'>} e
 * @returns {void}
 */
export function record_game_kick(script_id: string, e: Omit<game_kick_entry, 'ts'>): void {

  if (!__auth_uuid_re.test(script_id)) return
  const __redis = get_redis()
  if (!__redis) return

  const __message = (e.message || '').slice(0, __GKICK_MSG_MAX)
  if (__message.length === 0) return

  const __entry: game_kick_entry = {
    ts        : Date.now(),
    place_id  : typeof e.place_id === 'number' && Number.isFinite(e.place_id) ? e.place_id : null,
    place_name: (e.place_name || '').slice(0, __GKICK_NAME_MAX),
    message   : __message,
    error_code: e.error_code ? String(e.error_code).slice(0, __GKICK_CODE_MAX) : null,
    kicked_by : e.kicked_by === 'client' ? 'client' : 'server',
  }

  const __key = __gkick_key(script_id)
  void (async () => {
    try {
      await __redis.lpush(__key, JSON.stringify(__entry))
      await __redis.ltrim(__key, 0, __GKICK_CAP - 1)
      await __redis.expire(__key, __GKICK_TTL_S)
    } catch {
      // - non-fatal. - \\
    }
  })()

}

/**
 * @description read a script's recent game kicks, newest-first, within a day window. [] when Redis is
 *   unavailable or the id is not uuid-shaped.
 * @param {string} script_id - uuid-shaped script id.
 * @param {number} days - window in days; clamped to the 45-day list retention.
 * @returns {Promise<game_kick_entry[]>}
 */
export async function read_game_kicks(script_id: string, days: number): Promise<game_kick_entry[]> {

  if (!__auth_uuid_re.test(script_id)) return []
  const __redis = get_redis()
  if (!__redis) return []

  const __since = Date.now() - Math.min(Math.max(Math.trunc(days), 1), 45) * 24 * 60 * 60 * 1000
  const __raw   = await __redis.lrange(__gkick_key(script_id), 0, __GKICK_CAP - 1).catch(() => [] as string[])
  const __out: game_kick_entry[] = []
  for (const __s of __raw) {
    try {
      const __e = JSON.parse(__s) as game_kick_entry
      if (typeof __e.ts === 'number' && __e.ts >= __since) __out.push(__e)
    } catch { /* skip corrupt - \\ */ }
  }
  return __out

}

// !!! WEBSOCKET / SESSION EVENT LOG — connect / disconnect / kick / reject across the WS lifecycle !!! \\
// - distinct from the loader-error/kick logs (HTTP auth events): this captures the REALTIME WS session - \\
// - lifecycle (server.ts + ws_registry) — who connected, who dropped (+ close code), who got kicked     - \\
// - (+ why), and which upgrade attempts were rejected. operator-only; tagged kind:'ws' on the channel.   - \\

export interface ws_event_entry {
  ts         : number
  event      : 'connect' | 'disconnect' | 'kick' | 'reject'   // - coarse lifecycle bucket            - \\
  reason     : string                                         // - close_1006 | ws_token_mismatch | …  - \\
  session_id?: string
  ip_hash   ?: string
  code      ?: number                                         // - WS close code (disconnect)          - \\
  detail    ?: string
}

const __WSLOG_KEY = 'wslog:loader'                 // - capped list of WS lifecycle events - \\

/**
 * @description append one WS lifecycle event to the capped Redis list + live-push it (tagged 'ws').
 *   fire-and-forget, null-safe — must never affect the WS path.
 * @param {Omit<ws_event_entry, 'ts'>} e
 * @returns {void}
 */
export function record_ws_event(e: Omit<ws_event_entry, 'ts'>): void {

  const __redis = get_redis()
  if (!__redis) return

  const __entry: ws_event_entry = { ts: Date.now(), ...e }
  const __payload = JSON.stringify(__entry)

  const __ws_day = dbg_cache.wib_day(new Date(__entry.ts))
  __bump(__ws_day, 'ws', __entry.event)
  __bump(__ws_day, 'wsreason', __entry.reason)

  void (async () => {
    try {
      await __redis.lpush(__WSLOG_KEY, __payload)
      await __redis.ltrim(__WSLOG_KEY, 0, __CAP - 1)
      await __redis.publish(__EXEC_LOG_CHANNEL, JSON.stringify({ kind: 'ws', entry: __entry }))
    } catch {
      // - non-fatal. - \\
    }
  })()

}

/**
 * @description read the recent WS lifecycle events, newest-first. [] when Redis is unavailable.
 * @returns {Promise<ws_event_entry[]>}
 */
export async function read_ws_events(): Promise<ws_event_entry[]> {

  const __redis = get_redis()
  if (!__redis) return []

  const __raw = await __redis.lrange(__WSLOG_KEY, 0, __CAP - 1).catch(() => [] as string[])
  const __out: ws_event_entry[] = []
  for (const __s of __raw) {
    try { __out.push(JSON.parse(__s) as ws_event_entry) } catch { /* skip corrupt - \\ */ }
  }
  return __out

}

// !!! WEBSOCKET MESSAGE LOG — the actual frames sent to / received from the loader (payload values) !!! \\
// - distinct from the ws lifecycle log above: this captures real message TRAFFIC (server→loader        - \\
// - 'message'/'kick' sends + loader→server inbound frames). heartbeat ping/pong is intentionally NOT    - \\
// - logged here — it would flood the capped list and bury real messages. operator-only; kind:'wsmsg'.   - \\

export interface ws_msg_entry {
  ts         : number
  direction  : 'send' | 'recv'      // - send = server→loader, recv = loader→server - \\
  type       : string               // - message | kick | sessionkill | …           - \\
  message    : string               // - the payload value (decoded inner payload)  - \\
  session_id?: string
  ip_hash   ?: string
}

const __WSMSGLOG_KEY = 'wsmsglog:loader'           // - capped list of WS message traffic - \\

/**
 * @description append one WS message (send/recv) to the capped Redis list + live-push it (kind 'wsmsg').
 *   fire-and-forget, null-safe — must never affect the WS path. payload is truncated to keep entries small.
 * @param {Omit<ws_msg_entry, 'ts'>} e
 * @returns {void}
 */
export function record_ws_msg(e: Omit<ws_msg_entry, 'ts'>): void {

  const __redis = get_redis()
  if (!__redis) return

  const __entry: ws_msg_entry = { ts: Date.now(), ...e, message: (e.message ?? '').slice(0, 600) }
  const __payload = JSON.stringify(__entry)

  __bump(dbg_cache.wib_day(new Date(__entry.ts)), 'wsmsg', __entry.direction)

  void (async () => {
    try {
      await __redis.lpush(__WSMSGLOG_KEY, __payload)
      await __redis.ltrim(__WSMSGLOG_KEY, 0, __CAP - 1)
      await __redis.publish(__EXEC_LOG_CHANNEL, JSON.stringify({ kind: 'wsmsg', entry: __entry }))
    } catch {
      // - non-fatal. - \\
    }
  })()

}

/**
 * @description read the recent WS message traffic, newest-first. [] when Redis is unavailable.
 * @returns {Promise<ws_msg_entry[]>}
 */
export async function read_ws_msgs(): Promise<ws_msg_entry[]> {

  const __redis = get_redis()
  if (!__redis) return []

  const __raw = await __redis.lrange(__WSMSGLOG_KEY, 0, __CAP - 1).catch(() => [] as string[])
  const __out: ws_msg_entry[] = []
  for (const __s of __raw) {
    try { __out.push(JSON.parse(__s) as ws_msg_entry) } catch { /* skip corrupt */ }
  }
  return __out

}

// !!! TESTING-MODE VERBOSE LOG — opt-in loader flow / anti-tamper / init-result lines for the Loader tab !!! \\
// - only written when an operator has testing mode ON and the session is in scope (see core/cache/        - \\
// - loader_testing.ts). a SEPARATE capped stream so a verbose burst can't evict the normal exec/error/    - \\
// - kick logs. tagged kind:'test' on the shared channel so the operator dashboard routes it to the console. - \\

export interface test_log_entry {
  ts         : number
  session_id?: string
  discord_id?: string | null
  level      : 'info' | 'warn' | 'error'
  tag        : string                             // - coarse stage: 'init' | 'anti_tamper' | 'flow' | 'decrypt' | … - \\
  message    : string
}

const __TESTLOG_KEY = 'testlog:loader'             // - capped list of verbose testing-mode lines - \\
const __TEST_CAP    = 500

/**
 * @description append one verbose testing-mode line to its capped Redis list + live-push it (tagged
 *   'test'). fire-and-forget, null-safe — must never affect the auth path.
 * @param {Omit<test_log_entry, 'ts'>} e
 * @returns {void}
 */
export function record_test(e: Omit<test_log_entry, 'ts'>): void {

  const __redis = get_redis()
  if (!__redis) return

  const __entry: test_log_entry = { ts: Date.now(), ...e }
  const __payload = JSON.stringify(__entry)

  void (async () => {
    try {
      await __redis.lpush(__TESTLOG_KEY, __payload)
      await __redis.ltrim(__TESTLOG_KEY, 0, __TEST_CAP - 1)
      await __redis.publish(__EXEC_LOG_CHANNEL, JSON.stringify({ kind: 'test', entry: __entry }))
    } catch {
      // - non-fatal. - \\
    }
  })()

}

/**
 * @description read the recent testing-mode lines, newest-first. [] when Redis is unavailable.
 * @returns {Promise<test_log_entry[]>}
 */
export async function read_test(): Promise<test_log_entry[]> {

  const __redis = get_redis()
  if (!__redis) return []

  const __raw = await __redis.lrange(__TESTLOG_KEY, 0, __TEST_CAP - 1).catch(() => [] as string[])
  const __out: test_log_entry[] = []
  for (const __s of __raw) {
    try { __out.push(JSON.parse(__s) as test_log_entry) } catch { /* skip corrupt - \\ */ }
  }
  return __out

}

/**
 * @description flush the testing-mode stream + notify watchers (tagged 'test_clear'). no-op without Redis.
 * @returns {Promise<void>}
 */
export async function clear_test(): Promise<void> {

  const __redis = get_redis()
  if (!__redis) return
  try {
    await __redis.del(__TESTLOG_KEY)
    await __redis.publish(__EXEC_LOG_CHANNEL, JSON.stringify({ kind: 'test_clear' }))
  } catch {
    // - non-fatal. - \\
  }

}
