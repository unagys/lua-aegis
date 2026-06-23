import { get_redis }          from '@core/cache/redis'
import { write_debug_record } from './debug_redis_store'
import type { debug_record }  from './debug_types'

// - discord DM transport buat lapis high-signal. kirim record sebagai FILE JSON ke owner. reuse bot   - \\
// - token (DEBUG_DM_BOT_TOKEN terdesignasi, atau token pertama pool DISCORD_BOT_TOKEN). fire-and-      - \\
// - forget + throttle global biar nggak nabrak rate-limit Discord. gagal → log balik ke redis (TANPA  - \\
// - recursion). DM butuh bot se-guild sama owner; kalau buka DM gagal → fallback channel (opsional).   - \\

const __API                     = 'https://discord.com/api/v10'
const __DEFAULT_DM_USER_ID      = '1118453649727823974'   // - owner; override via DEBUG_DM_DISCORD_ID  - \\
const __DEFAULT_MIN_INTERVAL_MS = 1500
const __DM_CHANNEL_KEY          = 'dbglog:dm:chan'
const __HTTP_TIMEOUT_MS         = 5000

let __chan_memo : string | null = null     // - in-proc cache of the resolved DM channel id - \\
let __last_dm_at: number        = 0        // - global throttle clock (unix ms)             - \\

function __dm_enabled(): boolean {

  return (process.env.DEBUG_DM_ENABLED ?? '1') !== '0'

}

function __target_user_id(): string {

  return (process.env.DEBUG_DM_DISCORD_ID ?? '').trim() || __DEFAULT_DM_USER_ID

}

// - designated DM token first, else the first configured pool token. NOT round-robin: a DM needs the   - \\
// - specific bot that shares a guild with the owner (round-robin could pick one that doesn't).          - \\
function __dm_token(): string {

  const __designated = (process.env.DEBUG_DM_BOT_TOKEN ?? '').trim()
  if (__designated) return __designated
  const __legacy = (process.env.DISCORD_BOT_TOKEN ?? '').trim()
  if (__legacy) return __legacy
  return (process.env.DISCORD_BOT_TOKEN_1 ?? '').trim()

}

function __min_interval_ms(): number {

  const __raw = parseInt(process.env.DEBUG_DM_MIN_INTERVAL_MS ?? '', 10)
  return Number.isFinite(__raw) && __raw >= 0 ? __raw : __DEFAULT_MIN_INTERVAL_MS

}

function __throttle_ok(): boolean {

  const __now = Date.now()
  if (__now - __last_dm_at < __min_interval_ms()) return false
  __last_dm_at = __now
  return true

}

function __file_name(record: debug_record): string {

  const __event = record.event.replace(/[^a-z0-9._-]+/gi, '_').slice(0, 60)
  return `debug_${record.domain}_${__event}_${record.ts}.json`

}

function __summary_line(record: debug_record, suppressed: number): string {

  const __parts = [record.severity, record.domain, record.event]
  if (record.code) __parts.push(record.code)
  const __head = __parts.join(' · ')
  const __supp = suppressed > 0 ? ` · +${suppressed} more suppressed` : ''
  const __msg  = record.message ? `\n${record.message}` : ''
  return `${__head}${__supp}${__msg}`.slice(0, 1900)

}

// - open a DM channel with the owner (POST /users/@me/channels). returns channel id or null. - \\
async function __open_dm_channel(token: string): Promise<string | null> {

  const __ctl   = new AbortController()
  const __timer = setTimeout(() => __ctl.abort(), __HTTP_TIMEOUT_MS)
  try {
    const __res = await fetch(`${__API}/users/@me/channels`, {
      method : 'POST',
      headers: { Authorization: `Bot ${token}`, 'Content-Type': 'application/json' },
      body   : JSON.stringify({ recipient_id: __target_user_id() }),
      signal : __ctl.signal,
    })
    if (!__res.ok) return null
    const __json = await __res.json().catch(() => null) as { id?: string } | null
    return typeof __json?.id === 'string' ? __json.id : null
  } catch {
    return null
  } finally {
    clearTimeout(__timer)
  }

}

// - resolve the DM channel id: in-proc memo → redis cache → open fresh + cache. null on failure. - \\
async function __resolve_dm_channel(token: string): Promise<string | null> {

  if (__chan_memo) return __chan_memo

  const __redis = get_redis()
  if (__redis) {
    const __cached = await __redis.get(__DM_CHANNEL_KEY).catch(() => null)
    if (__cached) { __chan_memo = __cached; return __cached }
  }

  const __id = await __open_dm_channel(token)
  if (__id) {
    __chan_memo = __id
    if (__redis) await __redis.set(__DM_CHANNEL_KEY, __id).catch(() => {})
  }
  return __id

}

// - POST the record as a JSON file attachment to a channel. returns true on 2xx. NOTE: must NOT set    - \\
// - Content-Type — FormData sets the multipart boundary itself.                                        - \\
async function __post_file(channel_id: string, record: debug_record, suppressed: number, token: string): Promise<boolean> {

  const __ctl   = new AbortController()
  const __timer = setTimeout(() => __ctl.abort(), __HTTP_TIMEOUT_MS)
  try {
    const __filename = __file_name(record)
    const __form     = new FormData()
    __form.append('payload_json', JSON.stringify({
      content    : __summary_line(record, suppressed),
      attachments: [{ id: 0, filename: __filename }],
    }))
    __form.append('files[0]', new Blob([JSON.stringify(record, null, 2)], { type: 'application/json' }), __filename)

    const __res = await fetch(`${__API}/channels/${channel_id}/messages`, {
      method : 'POST',
      headers: { Authorization: `Bot ${token}` },
      body   : __form,
      signal : __ctl.signal,
    })
    return __res.ok
  } catch {
    return false
  } finally {
    clearTimeout(__timer)
  }

}

// - record a delivery failure to redis WITHOUT dispatching another DM (avoid recursion). - \\
function __log_dm_failure(record: debug_record): void {

  write_debug_record({
    ts        : Date.now(),
    requestid : crypto.randomUUID(),
    severity  : 'warn',
    domain    : 'system',
    event     : 'debug.dm_failed',
    message   : 'failed to deliver debug DM to owner',
    context   : { original_event: record.event, original_domain: record.domain },
  })

}

/**
 * @description deliver one debug record to the owner as a JSON file DM. fire-and-forget: returns
 *   immediately, never throws. no-ops when disabled / no token / globally throttled. on transport
 *   failure, retries via DEBUG_DM_FALLBACK_CHANNEL_ID (if set) then logs the failure to Redis.
 * @param {debug_record} record
 * @param {number} [suppressed_count] - events coalesced into this one since the last send
 * @returns {void}
 */
export function dispatch_dm(record: debug_record, suppressed_count = 0): void {

  if (!__dm_enabled()) return
  const __token = __dm_token()
  if (!__token) return
  if (!__throttle_ok()) return

  void (async () => {
    try {
      const __channel = await __resolve_dm_channel(__token)
      if (__channel && await __post_file(__channel, record, suppressed_count, __token)) return

      // - DM open/send failed → drop stale memo + cache so the next attempt re-opens the channel. - \\
      __chan_memo   = null
      const __redis = get_redis()
      if (__redis) await __redis.del(__DM_CHANNEL_KEY).catch(() => {})

      const __fallback = (process.env.DEBUG_DM_FALLBACK_CHANNEL_ID ?? '').trim()
      if (__fallback && await __post_file(__fallback, record, suppressed_count, __token)) return

      __log_dm_failure(record)
    } catch {
      __log_dm_failure(record)
    }
  })()

}
