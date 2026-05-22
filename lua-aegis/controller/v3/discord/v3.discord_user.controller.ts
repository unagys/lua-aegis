import { NextRequest, NextResponse }    from 'next/server'
import * as jose                        from 'jose'
import * as rate_limit                  from '@core/security/rateLimit'
import * as middleware                  from '@core/security/requestGuard'
import * as models                      from '@/models'
import * as audit                       from '@core/logger/audit'
import * as users_dal                   from '@core/database/dal/users'
import { __rl_api_public }              from '@/lib/constants'
import * as env                         from '@/lib/env'

/**
 * @description resolve the caller's account UUID from the session cookie. used to scope per-account
 *   rate-limit buckets on the Discord proxy so a single user can't blast the lookup oracle.
 * @param {NextRequest} req
 * @returns {Promise<string | null>} caller account UUID or null if no/invalid session
 */
async function __resolve_caller_id(req: NextRequest): Promise<string | null> {

  const __token = req.cookies.get('__atmc__sess__')?.value
  if (!__token) return null
  try {
    const __secret      = new TextEncoder().encode(env.req_secret('JWT_SECRET', 'dev-secret-change-me'))
    const { payload }   = await jose.jwtVerify(__token, __secret, { algorithms: ['HS256'] })
    return typeof payload.sub === 'string' && payload.sub.length > 0 ? payload.sub : null
  } catch { return null }

}

// - thin Discord proxy: fetches user profile (avatar, banner, badges, accent color) using bot token. - \\
// - response is cached in-memory for 1h to avoid Discord rate limits.                                - \\

const __discord_id_re = /^\d{17,20}$/
// - cache TTL is generous because Discord profiles change rarely AND the dashboard's reconcile      - \\
// - path writes back any drift it sees on every visit. 24h means a single sweep keeps a 50k-user    - \\
// - dashboard hot for a whole day, so subsequent browses charge ~0 Discord calls.                    - \\
const __cache_ttl_ms  = 24 * 60 * 60 * 1000

// - bot-token pool. discord rate-limits per token, not per IP, so rotating across N tokens         - \\
// - multiplies our /users/{id} throughput by N. tokens are auto-detected from env at module load:   - \\
// -   DISCORD_BOT_TOKEN        — legacy single token (still honored)                                 - \\
// -   DISCORD_BOT_TOKEN_1..32  — numbered slots; add as many as you want, no code change required.   - \\
// - duplicates dedupe automatically. on each outbound request we pick the next token round-robin.     - \\
function __load_bot_tokens(): string[] {

  const __out: string[] = []
  // - legacy single-token env. kept for backward compat. - \\
  const __legacy = process.env.DISCORD_BOT_TOKEN
  if (typeof __legacy === 'string' && __legacy.length > 0) __out.push(__legacy)
  // - numbered slots: cap at 32 because that's already absurdly more than anyone needs (32 × 50 = 1600 req/s) - \\
  for (let i = 1; i <= 32; i++) {
    const v = process.env[`DISCORD_BOT_TOKEN_${i}`]
    if (typeof v === 'string' && v.length > 0) __out.push(v)
  }
  return Array.from(new Set(__out))

}

const __bot_tokens = __load_bot_tokens()
let   __token_idx  = 0

if (__bot_tokens.length === 0) {
  console.log('[ - DISCORD_PROXY - ] WARN: no bot tokens configured. set DISCORD_BOT_TOKEN or DISCORD_BOT_TOKEN_N to enable Discord profile lookups.')
} else {
  console.log(`[ - DISCORD_PROXY - ] loaded ${__bot_tokens.length} bot token${__bot_tokens.length === 1 ? '' : 's'} for round-robin`)
}

/**
 * @description round-robin token picker. caller is responsible for guarding "no tokens configured"
 *   via __bot_tokens.length elsewhere — this returns the first token if called on an empty pool to
 *   avoid throwing inside the fetch path; the public endpoints already 503 when the pool is empty.
 * @returns {string} the bot token to use for the next outbound Discord call
 */
function __pick_token(): string {

  const __t = __bot_tokens[__token_idx % Math.max(1, __bot_tokens.length)]
  __token_idx = (__token_idx + 1) % Math.max(1, __bot_tokens.length)
  return __t ?? ''

}

// - LRU cap: hard ceiling on the in-memory cache to prevent unbounded RAM growth from unique-ID   - \\
// - lookups. 50k matches the realistic upper bound of a single project's user count (lines up with - \\
// - __max_import in v3.users_manage), so a fully-warmed cache covers an entire project without      - \\
// - eviction churn. each entry is ~1 KB → ~50 MB ceiling, fine for a Node process.                  - \\
const __cache_cap = 50_000

interface __cached {
  body   : Record<string, unknown>
  expires: number
}

const __cache = new Map<string, __cached>()

/**
 * @description LRU put: deletes the oldest entry when at cap, then inserts. Map iteration order is
 *   insertion order in JS, so deleting the first key drops the oldest. re-set on hit refreshes the
 *   key's position.
 * @param {string} key
 * @param {__cached} value
 */
function __cache_put(key: string, value: __cached): void {

  if (__cache.has(key)) __cache.delete(key)
  else if (__cache.size >= __cache_cap) {
    const __oldest = __cache.keys().next().value
    if (__oldest !== undefined) __cache.delete(__oldest)
  }
  __cache.set(key, value)

}

// - negative cache for Discord 404s. discord_ids that don't resolve (deleted account, never existed) - \\
// - get a 1h tombstone so we don't keep wasting Discord calls retrying them on every page nav. only - \\
// - 404 is cached negatively — transient errors (429 / 5xx / network) stay un-cached so the next   - \\
// - try can succeed. cap matches the positive cache so total memory pressure stays bounded.         - \\
const __neg_cache         = new Map<string, number>()  // - discord_id → expires_at (unix ms) - \\
const __NEG_CACHE_404_MS  = 60 * 60 * 1000             // - 1h - \\

/**
 * @description peek at the negative cache. returns true when the id has a non-expired tombstone.
 * @param {string} discord_id
 * @param {number} now - Date.now() at call time
 * @returns {boolean}
 */
function __is_neg_cached(discord_id: string, now: number): boolean {

  const __exp = __neg_cache.get(discord_id)
  if (__exp == null)  return false
  if (__exp <= now) { __neg_cache.delete(discord_id); return false }
  return true

}

/**
 * @description insert a 404 tombstone for this id. evicts oldest when at cap.
 * @param {string} discord_id
 * @param {number} now - Date.now() at call time
 */
function __neg_cache_put(discord_id: string, now: number): void {

  if (__neg_cache.size >= __cache_cap) {
    const __oldest = __neg_cache.keys().next().value
    if (__oldest !== undefined) __neg_cache.delete(__oldest)
  }
  __neg_cache.set(discord_id, now + __NEG_CACHE_404_MS)

}

/**
 * @description build a synthetic "Unknown user" response for ids that returned 404 from Discord.
 *   used alongside the negative cache so the client sees a stable display ("Unknown user" + default
 *   Discord avatar) instead of "User #xxxxxx" → retry → "User #xxxxxx" loop.
 * @param {string} discord_id
 * @returns {Record<string, unknown>}
 */
function __build_response_unknown(discord_id: string): Record<string, unknown> {

  // - default-avatar index uses the Discord migration formula: (id >> 22) % 6. - \\
  let __idx = 0
  try { __idx = Number((BigInt(discord_id) >> 22n) % 6n) } catch { /* malformed id, fall through to 0 */ }
  return {
    id             : discord_id,
    username       : 'unknown',
    display_name   : 'Unknown user',
    avatar_url     : `https://cdn.discordapp.com/embed/avatars/${__idx}.png`,
    is_animated    : false,
    banner_url     : null,
    banner_animated: false,
    accent_color   : null,
    banner_color   : null,
    public_flags   : 0,
    badges         : [],
  }

}

const __flag_map: Record<number, string> = {
  1       : 'Discord Employee',
  2       : 'Partnered Server Owner',
  4       : 'HypeSquad Events',
  8       : 'Bug Hunter Level 1',
  64      : 'HypeSquad Bravery',
  128     : 'HypeSquad Brilliance',
  256     : 'HypeSquad Balance',
  512     : 'Early Supporter',
  1024    : 'Team User',
  4096    : 'Bug Hunter Level 2',
  16384   : 'Verified Bot',
  65536   : 'Early Verified Bot Developer',
  131072  : 'Discord Certified Moderator',
  262144  : 'Bot HTTP Interactions',
  1048576 : 'Active Developer',
}

/**
 * @description bit-decode public_flags into named badges
 * @param {number | undefined} public_flags
 * @returns {string[]}
 */
function __parse_flags(public_flags: number | undefined): string[] {

  if (!public_flags) return []
  const out: string[] = []
  for (const [bit, name] of Object.entries(__flag_map)) {
    if (public_flags & parseInt(bit, 10)) out.push(name)
  }
  return out

}

interface __discord_user {
  id                     : string
  username               : string
  global_name?           : string | null
  avatar?                : string | null
  banner?                : string | null
  discriminator?         : string
  accent_color?          : number | null
  banner_color?          : string | null
  public_flags?          : number
  avatar_decoration_data?: unknown
}

// - max retries when Discord 429s us. kept tight so a single batch doesn't sit in flight for a    - \\
// - minute or more — the CLIENT runs its own exp-backoff retry sweep, so server-side persistence  - \\
// - just delays the stream close and starves later sweep ticks. 1 retry uses a different bot token - \\
// - via __pick_token rotation, which catches the common "one bucket exhausted" case.                - \\
const __FETCH_MAX_RETRY = 1
// - cap on the Retry-After header. short cap because we want to release the batch quickly. if      - \\
// - Discord wants more than 3s, surface the 429 to the client and let it schedule a proper retry    - \\
// - with the per-id backoff (5s/15s/45s/...). this keeps individual request latency bounded.        - \\
const __RETRY_AFTER_CAP_MS = 3_000

// - cloudflare ban shield. per Discord docs: 10,000 invalid responses (401/403/429) per 10 minutes - \\
// - = automatic Cloudflare IP ban. we track 429s in a rolling 10-min window and refuse new outbound - \\
// - calls when we cross __CF_BAN_THRESHOLD, opening a forced cooldown until the count decays.        - \\
// - M-1 fix: threshold lowered 5000→2000 so we cut off well before CF's hard ceiling instead of      - \\
// - "half" — multi-account abuse pattern (3 attackers each pushing 1.6k 429s) used to slip through.   - \\
const __CF_BAN_WINDOW_MS  = 10 * 60 * 1000
const __CF_BAN_THRESHOLD  = 2_000
const __429_timestamps: number[] = []

// !!! M-1 fix: per-account miss-strike tracking with exponential-backoff lock !!! \\
// - if a caller blows the per-account batch miss limit __MISS_STRIKE_THRESHOLD times inside the      - \\
// - rolling __MISS_STRIKE_WINDOW_MS, lock them out for __MISS_STRIKE_LOCK_MS. legitimate dashboard    - \\
// - browsing stays well under 300 misses/5min (LRU + DB cache absorb everything), so a caller that    - \\
// - keeps tripping the limit is almost certainly trying to dump Discord profiles for harvesting.      - \\
const __MISS_STRIKE_WINDOW_MS = 30 * 60 * 1000           // - 30 min - \\
const __MISS_STRIKE_LOCK_MS   = 30 * 60 * 1000           // - 30 min lockout - \\
const __MISS_STRIKE_THRESHOLD = 3                        // - 3 strikes inside window = locked - \\
const __MISS_STRIKE_CAP       = 5_000                    // - hard cap on map size to bound memory - \\
const __miss_strikes          = new Map<string, { strikes: number[]; locked_until: number }>()

function __miss_strike_evict_if_full(): void {

  if (__miss_strikes.size < __MISS_STRIKE_CAP) return
  const __oldest = __miss_strikes.keys().next().value
  if (__oldest) __miss_strikes.delete(__oldest)

}

function __miss_strike_record(account_id: string): { locked_until: number } {

  const __now    = Date.now()
  const __cutoff = __now - __MISS_STRIKE_WINDOW_MS
  __miss_strike_evict_if_full()
  const __entry  = __miss_strikes.get(account_id) ?? { strikes: [], locked_until: 0 }
  __entry.strikes = __entry.strikes.filter(t => t > __cutoff)
  __entry.strikes.push(__now)
  if (__entry.strikes.length >= __MISS_STRIKE_THRESHOLD) {
    __entry.locked_until = __now + __MISS_STRIKE_LOCK_MS
    __entry.strikes      = []
  }
  __miss_strikes.set(account_id, __entry)
  return { locked_until: __entry.locked_until }

}

function __miss_strike_check_lock(account_id: string): number {

  const __entry = __miss_strikes.get(account_id)
  if (!__entry) return 0
  if (__entry.locked_until > Date.now()) return __entry.locked_until
  return 0

}

/**
 * @description record a 429 in the rolling window + prune stale entries. returns the live count.
 * @returns {number}
 */
function __record_429(): number {

  const __now    = Date.now()
  const __cutoff = __now - __CF_BAN_WINDOW_MS
  __429_timestamps.push(__now)
  // - prune from the front while old entries exist. O(n) worst case but n is bounded by threshold. - \\
  while (__429_timestamps.length > 0 && __429_timestamps[0] < __cutoff) {
    __429_timestamps.shift()
  }
  return __429_timestamps.length

}

/**
 * @description fetch a Discord user via bot token. on 429 honors the Retry-After header and tries
 *   again with a different token from the rotation (up to __FETCH_MAX_RETRY times). detects
 *   X-RateLimit-Global to apply a longer pause when the entire bot bucket (not just /users/{id}) is
 *   exhausted, and bails out entirely when the Cloudflare-ban threshold is approached. throws on
 *   any non-2xx after retries are exhausted.
 * @param {string} discord_id
 * @param {number} [__attempt] internal — counts toward __FETCH_MAX_RETRY
 * @returns {Promise<__discord_user>}
 */
async function __fetch_discord_user(discord_id: string, __attempt = 0): Promise<__discord_user> {

  // - Cloudflare-ban shield: if we've collected too many 429s in the rolling window, refuse to make - \\
  // - more outbound calls. the proxy returns the throw as a normal "miss" which the client schedules - \\
  // - for retry — but importantly we DON'T add another 429 to the counter.                            - \\
  if (__429_timestamps.length >= __CF_BAN_THRESHOLD) {
    throw new Error(`Discord API 503 (cf_ban_shield: ${__429_timestamps.length} 429s in window)`)
  }

  // - 5s timeout: protects against slow-loris / hung Discord edge nodes. without it a flaky      - \\
  // - upstream can hold the request handler open until Node's default (long) timeout fires, then - \\
  // - combined with the in-memory cache leaves connections pinned and growing.                    - \\
  // - bot token comes from the round-robin pool (__pick_token) so each call uses the next slot in - \\
  // - rotation, multiplying our /users/{id} throughput by the size of the configured token pool.   - \\
  const res = await fetch(`https://discord.com/api/v10/users/${discord_id}`, {
    headers: { Authorization: `Bot ${__pick_token()}` },
    signal : AbortSignal.timeout(5000),
  })

  if (res.status === 429) {
    const __count = __record_429()
    // - X-RateLimit-Global = true means the ENTIRE bot account's 50 req/s budget is blown, not just  - \\
    // - the /users/{id} bucket. apply a bigger floor wait (5s) on top of whatever Retry-After says,   - \\
    // - because token rotation doesn't help a global hit — every bot in the pool will see the same.    - \\
    const __is_global = res.headers.get('x-ratelimit-global') === 'true'
    if (__attempt < __FETCH_MAX_RETRY) {
      // - Retry-After is "seconds" (sometimes float) per Discord docs. parse + cap + nudge by 100ms to - \\
      // - avoid hammering the bucket the instant it refills. on retry, __pick_token rotates so the     - \\
      // - next attempt almost certainly hits a different bot's bucket.                                  - \\
      const __raw      = res.headers.get('retry-after')
      const __secs     = __raw ? Math.max(0.1, parseFloat(__raw)) : 1
      const __floor_ms = __is_global ? 5_000 : 0
      const __wait     = Math.min(__RETRY_AFTER_CAP_MS, Math.max(__floor_ms, Math.floor(__secs * 1000) + 100))
      if (__count > 1_000 && __count % 500 === 0) {
        console.log(`[ - DISCORD - ] 429 watermark ${__count}/${__CF_BAN_THRESHOLD} (global=${__is_global})`)
      }
      await new Promise(r => setTimeout(r, __wait))
      return __fetch_discord_user(discord_id, __attempt + 1)
    }
  }

  if (!res.ok) throw new Error(`Discord API ${res.status}`)
  return res.json() as Promise<__discord_user>

}

export interface discord_user_lookup_result {
  id           : string
  username     : string
  display_name : string
  avatar_url   : string
}

/**
 * @description shared core: cached Discord user lookup. fetches username + display_name + avatar URL
 *   for a Discord user id, reusing the same in-memory cache as the public HTTP routes below. returns
 *   null when the id is malformed, the bot token isn't configured, or Discord 4xx's the lookup —
 *   callers should degrade gracefully (best-effort render with raw discord_id otherwise).
 *   used by the v3 whitelist + redeem handlers so the bot doesn't have to send username/avatar
 *   pass-through fields.
 * @param {string} discord_id
 * @returns {Promise<discord_user_lookup_result | null>}
 */
export async function discord_user_lookup(discord_id: string): Promise<discord_user_lookup_result | null> {

  if (!__discord_id_re.test(discord_id)) return null
  if (__bot_tokens.length === 0)         return null

  const __now = Date.now()
  const __c   = __cache.get(discord_id)
  if (__c && __c.expires > __now) {
    const __body = __c.body as { id?: string; username?: string; display_name?: string; avatar_url?: string }
    if (typeof __body.id === 'string' && typeof __body.username === 'string' && typeof __body.avatar_url === 'string') {
      return {
        id          : __body.id,
        username    : __body.username,
        display_name: __body.display_name ?? __body.username,
        avatar_url  : __body.avatar_url,
      }
    }
  }

  let user: __discord_user
  try {
    user = await __fetch_discord_user(discord_id)
  } catch (e) {
    console.log('[ - DISCORD_USER_LOOKUP - ] fetch failed:', (e as Error).message)
    return null
  }

  const __body = __build_response(user)
  __cache_put(discord_id, { body: __body, expires: __now + __cache_ttl_ms })

  return {
    id          : __body.id           as string,
    username    : __body.username     as string,
    display_name: __body.display_name as string,
    avatar_url  : __body.avatar_url   as string,
  }

}

/**
 * @description just-in-time Discord profile resolution for the loader auth path. when the cached
 *   users.discord_username column is non-null, returns it directly (zero Discord cost). when it's
 *   null AND a discord_id is linked, fetches fresh via the proxy (round-robin pool + LRU + retry)
 *   then writes the result back to every users row with that discord_id so subsequent execs hit
 *   the DB cache. on any failure (no discord_id, Discord 4xx/5xx, DB write error) returns null and
 *   the caller falls back to 'Unknown'.
 *
 *   first-exec latency: ~200-800ms when LRU miss + Discord round-trip needed. subsequent execs for
 *   the same Discord user: zero cost (read from DB / LRU).
 * @param {object} user - users row excerpt
 * @returns {Promise<{ username: string; avatar_url: string } | null>}
 */
export async function resolve_or_fetch_discord_profile(

  user: {
    discord_id      ?: string | null
    discord_username?: string | null
    discord_avatar  ?: string | null
  },

): Promise<{ username: string; avatar_url: string } | null> {

  // - already populated: return immediately, no Discord call. - \\
  if (user.discord_username && user.discord_avatar) {
    return { username: user.discord_username, avatar_url: user.discord_avatar }
  }
  // - even partial cache (username only) is usable for the loader response — the loader only sends - \\
  // - __discord_username, not avatar — so don't trigger a Discord roundtrip if username is set.    - \\
  if (user.discord_username) {
    return { username: user.discord_username, avatar_url: user.discord_avatar ?? '' }
  }

  // - no discord_id linked → nothing to fetch (e.g. legacy keys without Discord). - \\
  if (!user.discord_id) return null

  // - fetch fresh from Discord. discord_user_lookup handles LRU + token rotation + retry-after.  - \\
  // - on null return (404 / network / Cloudflare-shield), surface as null to caller.              - \\
  const __profile = await discord_user_lookup(user.discord_id)
  if (!__profile) return null

  // - reconcile every users row matching this discord_id so the next exec reads from DB cache.    - \\
  // - fire-and-forget so the loader response isn't blocked on the DB write.                       - \\
  void users_dal.users_update_discord_profile(user.discord_id, {
    discord_username: __profile.username,
    discord_avatar  : __profile.avatar_url,
  }).catch(() => { /* non-fatal: next read still triggers JIT resolve */ })

  return { username: __profile.username, avatar_url: __profile.avatar_url }

}

/**
 * @description build the response shape from a raw Discord user payload
 * @param {__discord_user} user
 * @returns {Record<string, unknown>}
 */
function __build_response(user: __discord_user): Record<string, unknown> {

  let avatar_url : string
  let is_animated = false
  if (user.avatar) {
    is_animated = user.avatar.startsWith('a_')
    const ext   = is_animated ? 'gif' : 'png'
    avatar_url  = `https://cdn.discordapp.com/avatars/${user.id}/${user.avatar}.${ext}?size=512`
  } else {
    const idx  = user.discriminator
      ? parseInt(user.discriminator, 10) % 5
      : Number((BigInt(user.id) >> 22n) % 6n)
    avatar_url = `https://cdn.discordapp.com/embed/avatars/${idx}.png`
  }

  let banner_url      : string | null = null
  let banner_animated = false
  if (user.banner) {
    banner_animated = user.banner.startsWith('a_')
    const ext       = banner_animated ? 'gif' : 'png'
    banner_url      = `https://cdn.discordapp.com/banners/${user.id}/${user.banner}.${ext}?size=1024`
  }

  return {
    id           : user.id,
    username     : user.username,
    display_name : user.global_name ?? user.username,
    avatar_url,
    is_animated,
    banner_url,
    banner_animated,
    accent_color : user.accent_color ?? null,
    banner_color : user.banner_color ?? null,
    public_flags : user.public_flags ?? 0,
    badges       : __parse_flags(user.public_flags),
  }

}

/**
 * @description build a partial response from the DB cache (users.discord_username + users.discord_avatar).
 *   used by the batch proxy as a secondary cache: after a server restart the in-memory LRU is empty,
 *   so we hit Postgres for previously-resolved snowflakes instead of re-hitting Discord. fields the
 *   DB doesn't track (banner, accent_color, badges, etc.) come back as null/empty — the dashboard's
 *   users list only reads display_name + avatar_url so the omission is invisible there. the user-
 *   detail modal still calls /api/v3/discord/user/:id (singular) which goes through the live Discord
 *   path on a cache miss, so the modal stays fully featured.
 *
 *   `discord_username` is the @handle (Discord's unique handle, no global_name) — we mirror it into
 *   `display_name` as the best available approximation. when Discord IS hit fresh, it'll come back
 *   with the proper global_name and overwrite this via reconcile.
 * @param {string} discord_id
 * @param {string} discord_username
 * @param {string} discord_avatar - already a full CDN URL (set by reconcile / redeem)
 * @returns {Record<string, unknown>}
 */
function __build_response_from_db(
  discord_id      : string,
  discord_username: string,
  discord_avatar  : string,
): Record<string, unknown> {

  return {
    id             : discord_id,
    username       : discord_username,
    display_name   : discord_username,                   // - best fallback when global_name unknown - \\
    avatar_url     : discord_avatar,
    is_animated    : discord_avatar.includes('/a_'),     // - heuristic: animated avatars have 'a_' in their hash segment - \\
    banner_url     : null,
    banner_animated: false,
    accent_color   : null,
    banner_color   : null,
    public_flags   : 0,
    badges         : [],
  }

}

/**
 * @description reconcile the users-table cache (discord_username, discord_avatar) against a fresh
 *   Discord API response. fire-and-forget — the modal's response shouldn't block on a write. flow:
 *     1. read cached username/avatar for this discord_id from the users table (any project, first row)
 *     2. compare against the live values just returned from Discord
 *     3. if either drifted, UPDATE every users row with this discord_id so the cached columns the
 *        list page reads (user.user_dc_username / user.user_dc_av) match what the modal just showed
 *     4. when no users row exists for this discord_id (dashboard-only profile lookup), skip silently
 *   never throws — the proxy MUST respond even when the DB layer is down.
 * @param {string} discord_id
 * @param {string} fresh_username  - Discord API "username" field
 * @param {string} fresh_avatar_url - canonical CDN URL we just rendered to the client
 * @returns {Promise<void>}
 */
async function __reconcile_users_cache(

  discord_id      : string,
  fresh_username  : string,
  fresh_avatar_url: string,

): Promise<void> {

  try {

    const __cached = await users_dal.user_discord_cache_by_id(discord_id)
    if (!__cached) return   // - no users row references this id; nothing to reconcile - \\

    const __username_drift = __cached.discord_username !== fresh_username
    const __avatar_drift   = __cached.discord_avatar   !== fresh_avatar_url
    if (!__username_drift && !__avatar_drift) return

    const __rows = await users_dal.users_update_discord_profile(discord_id, {
      discord_username: fresh_username,
      discord_avatar  : fresh_avatar_url,
    })
    console.log(`[ - DISCORD_USER - ] DB cache reconciled discord_id=${discord_id} rows=${__rows} username_drift=${__username_drift} avatar_drift=${__avatar_drift}`)

  } catch (e) {
    console.log('[ - DISCORD_USER - ] cache reconcile failed:', (e as Error).message)
  }

}

/**
 * @description GET /api/v3/discord/user/:discord_id — proxy + cache for Discord user lookups.
 *   returns avatar_url + banner_url + display_name + badges + accent/banner colors.
 *   used by dashboard "View User" modal to render banner header + avatar.
 *   also reconciles the users-table cache (discord_username, discord_avatar) so the list page
 *   picks up profile changes on the next refresh without a separate sync job.
 * @param {NextRequest} req
 * @param {{ discord_id: string }} params
 * @returns {Promise<NextResponse>} 200 { user } | 4xx
 */
export async function handle_discord_user(

  req   : NextRequest,
  params: { discord_id: string },

): Promise<NextResponse> {

  const ip   = middleware.get_client_ip(req)
  const rl   = rate_limit.check_rate_limit(`discord_user:${ip}`, __rl_api_public.window_ms, __rl_api_public.max)
  const hdrs = rate_limit.rate_limit_headers(__rl_api_public.max, rl.remaining, rl.reset_ms)

  if (!rl.allowed) {
    return NextResponse.json(models.err_response('Rate limit exceeded', 'RATE_LIMIT'), { status: 429, headers: hdrs })
  }

  // - require an authenticated dashboard caller. middleware already gates /api/v3/* on session,    - \\
  // - but the proxy was treated as "any authenticated user can resolve any Discord id" — a free     - \\
  // - profile-lookup oracle. tightened: caller_id is required for the per-account brute-rate gate.   - \\
  const __caller_id = await __resolve_caller_id(req)
  if (!__caller_id) {
    return NextResponse.json(models.err_response('Unauthorized', 'UNAUTHORIZED'), { status: 401, headers: hdrs })
  }

  // - M-1 fix: shared lockout with the batch endpoint. attacker can't split between single + batch  - \\
  // - to evade — both contribute strikes and both observe the lock.                                 - \\
  const __locked_until_single = __miss_strike_check_lock(__caller_id)
  if (__locked_until_single > 0) {
    audit.audit_log({
      event   : 'auth.failure',
      metadata: { reason: 'discord_proxy_single_locked', caller_id: __caller_id, locked_until: __locked_until_single },
    })
    return NextResponse.json(models.err_response('Too many lookups — try again later', 'RATE_LIMIT'), { status: 429, headers: hdrs })
  }

  // - per-account bucket: 60 lookups / 5 min per dashboard caller. resolves dozens of users on a   - \\
  // - typical project page; abuses (dumping every Discord user) get throttled fast.                 - \\
  const __per_acct_rl = rate_limit.check_rate_limit(
    rate_limit.rl_key_credential('discord_user', __caller_id),
    5 * 60 * 1000,
    60,
  )
  if (!__per_acct_rl.allowed) {
    const __strike_single = __miss_strike_record(__caller_id)
    audit.audit_log({
      event   : 'auth.failure',
      metadata: { reason: 'discord_proxy_per_account_rate_limit', caller_id: __caller_id, discord_id: params.discord_id, locked_until: __strike_single.locked_until },
    })
    return NextResponse.json(models.err_response('Rate limit exceeded', 'RATE_LIMIT'), { status: 429, headers: hdrs })
  }

  if (!__discord_id_re.test(params.discord_id)) {
    return NextResponse.json(models.err_response('Invalid Discord ID', 'VALIDATION'), { status: 422, headers: hdrs })
  }

  if (__bot_tokens.length === 0) {
    return NextResponse.json(models.err_response('Discord proxy not configured', 'NOT_CONFIGURED'), { status: 503, headers: hdrs })
  }

  // - force_refresh=true skips the LRU cache AND evicts the existing entry, so the next caller too  - \\
  // - gets the fresh fetch. used by the client when a stored CDN avatar URL 404s (Discord rotates    - \\
  // - the avatar hash → old URL becomes a permanent 404 → re-fetch + persist the new URL). drift     - \\
  // - reconcile below still runs so the users-table cache gets the fresh URL too.                     - \\
  const __force_refresh = req.nextUrl.searchParams.get('force_refresh') === 'true'
  if (__force_refresh) __cache.delete(params.discord_id)

  const __now    = Date.now()
  const __cached = __force_refresh ? null : __cache.get(params.discord_id)
  if (__cached && __cached.expires > __now) {
    // - even on an in-memory cache hit, reconcile the DB cache: if a previous request populated   - \\
    // - the memory cache before users rows existed for this id, the DB columns may still be stale. - \\
    void __reconcile_users_cache(
      params.discord_id,
      (__cached.body.username   as string | undefined) ?? '',
      (__cached.body.avatar_url as string | undefined) ?? '',
    )
    return NextResponse.json(models.ok_response({ user: __cached.body, cached: true }), { status: 200, headers: hdrs })
  }

  let user: __discord_user
  try {
    user = await __fetch_discord_user(params.discord_id)
  } catch (e) {
    console.log('[ - DISCORD_USER - ] fetch failed:', (e as Error).message)
    return NextResponse.json(models.err_response('Discord user not found', 'NOT_FOUND'), { status: 404, headers: hdrs })
  }

  const body = __build_response(user)
  __cache_put(params.discord_id, { body, expires: __now + __cache_ttl_ms })

  // - fire-and-forget DB-cache reconcile (compares users.discord_username / discord_avatar vs the - \\
  // - live profile we just built; updates every users row matching this discord_id on drift).     - \\
  void __reconcile_users_cache(
    params.discord_id,
    body.username   as string,
    body.avatar_url as string,
  )

  return NextResponse.json(
    models.ok_response({ user: body, cached: false }),
    { status: 200, headers: hdrs },
  )

}

// !!! BATCH DETAILS — STREAMING !!! \\

/**
 * @description POST /api/v3/discord/user/details — bulk Discord profile resolver, NDJSON-streamed.
 *
 *   request body: { ids: string[] } (max 500).
 *   query: ?force_refresh=true skips every cache layer (LRU / DB / neg) and forces a fresh
 *     Discord fetch for every id. used by the client-side avatar 404 recovery path. per-account
 *     miss budget + lockout + CF-ban shield still apply so a runaway client can't dump Discord
 *     into oblivion; the per-account 300/5min budget caps a force_refresh batch at ~300 ids
 *     before the caller starts taking miss-strikes.
 *   response: chunked `application/x-ndjson`. each line is one JSON object:
 *     { id: string, user: profile }   — resolved (LRU / DB / synthetic / fresh Discord)
 *     { id: string, error: string  }  — fetch failed (429/network/etc) so the client can retry later
 *
 *   why streaming: cache + DB hits emit instantly; Discord-fetched profiles trickle in as each
 *   chunk's Promise.allSettled resolves. for a 50-id batch where 40 are cache-warm and 10 need
 *   Discord, the client sees the 40 paint immediately and the rest fill in over the next 1-3s
 *   instead of waiting for the whole batch before any UI updates.
 *
 *   auth + validation + per-account rate-limit still run synchronously up-front, so 4xx errors
 *   still come back as plain JSON.
 * @param {NextRequest} req
 * @returns {Promise<Response>} 200 NDJSON stream | 4xx JSON error envelope
 */
export async function handle_discord_users_batch(req: NextRequest): Promise<Response> {

  const ip   = middleware.get_client_ip(req)
  const rl   = rate_limit.check_rate_limit(`discord_users_batch:${ip}`, __rl_api_public.window_ms, __rl_api_public.max)
  const hdrs = rate_limit.rate_limit_headers(__rl_api_public.max, rl.remaining, rl.reset_ms)

  if (!rl.allowed) {
    return NextResponse.json(models.err_response('Rate limit exceeded', 'RATE_LIMIT'), { status: 429, headers: hdrs })
  }

  // - require auth — but defer the per-account rate-limit check until AFTER cache resolution so it - \\
  // - can charge by ACTUAL Discord-miss count instead of "1 per batch request". cache-hit-only      - \\
  // - requests then cost ~0 against the bucket, which is how a 50k-user dashboard stays browsable    - \\
  // - all day after the initial warm-up.                                                              - \\
  const __caller_id = await __resolve_caller_id(req)
  if (!__caller_id) {
    return NextResponse.json(models.err_response('Unauthorized', 'UNAUTHORIZED'), { status: 401, headers: hdrs })
  }

  if (__bot_tokens.length === 0) {
    return NextResponse.json(models.err_response('Discord proxy not configured', 'NOT_CONFIGURED'), { status: 503, headers: hdrs })
  }

  let payload: { ids?: unknown }
  try {
    payload = await req.json() as { ids?: unknown }
  } catch {
    return NextResponse.json(models.err_response('Invalid JSON body', 'VALIDATION'), { status: 400, headers: hdrs })
  }

  if (!Array.isArray(payload.ids)) {
    return NextResponse.json(models.err_response('Body must include "ids" array', 'VALIDATION'), { status: 422, headers: hdrs })
  }

  // - dedupe + drop anything that doesn't look like a snowflake (silently; partial fail is fine) - \\
  const __ids = Array.from(new Set(
    (payload.ids as unknown[])
      .filter((v): v is string => typeof v === 'string' && __discord_id_re.test(v)),
  ))

  // - empty input → close stream immediately with no lines (200 OK). - \\
  if (__ids.length === 0) {
    return new Response('', {
      status : 200,
      headers: { ...hdrs, 'Content-Type': 'application/x-ndjson; charset=utf-8' },
    })
  }

  // - hard cap so a runaway client can't queue 100k requests into Discord at once - \\
  if (__ids.length > 500) {
    return NextResponse.json(models.err_response('Too many ids — cap is 500 per request', 'VALIDATION'), { status: 422, headers: hdrs })
  }

  // - force_refresh=true: skip every cache layer for ALL ids in this request. used by the client-  - \\
  // - side avatar 404 recovery path (components/discord_avatar.tsx coalesces individual onError    - \\
  // - fires into one batched call here). per-account miss budget + miss-strike lockout + CF-ban     - \\
  // - shield still apply downstream so a runaway force_refresh caller can't dump the Discord cache. - \\
  const __force_refresh = req.nextUrl.searchParams.get('force_refresh') === 'true'

  // - phase 1 (synchronous, can short-circuit with 4xx): cache lookup + DB lookup + neg-cache. - \\
  // - phase 2 (streamed): rate-limit charge + Discord fetch with per-id emit.                  - \\
  const __now = Date.now()
  const __ready : Array<{ id: string; body: Record<string, unknown> }> = []   // - LRU/DB/neg hits, emit first - \\
  let __db_hits     = 0
  let __neg_skipped = 0
  const __discord_misses: string[] = []

  let __lru_hits = 0

  if (__force_refresh) {
    // - evict LRU entries up front so concurrent non-force readers don't keep serving the stale URL  - \\
    // - while we re-fetch. DB + neg cache stay readable for non-force callers; the streaming fetch    - \\
    // - below repopulates LRU + reconciles DB after each success.                                      - \\
    for (const id of __ids) __cache.delete(id)
    __discord_misses.push(...__ids)
  } else {
    const __misses_after_lru: string[] = []
    for (const id of __ids) {
      const __c = __cache.get(id)
      if (__c && __c.expires > __now) { __ready.push({ id, body: __c.body }); __lru_hits++ }
      else                            __misses_after_lru.push(id)
    }

    // - DB-cache layer (between LRU and Discord). single SQL round-trip for the LRU misses.       - \\
    const __post_db_misses: string[] = []
    if (__misses_after_lru.length > 0) {
      try {
        const __db = await users_dal.users_discord_profiles_by_ids(__misses_after_lru)
        for (const id of __misses_after_lru) {
          const __r = __db.get(id)
          if (__r?.discord_username && __r.discord_avatar) {
            // - DB-partial: username + avatar only, no banner/badges/accent_color (we don't store     - \\
            // - those columns). emit to client so the table populates immediately, but DO NOT cache    - \\
            // - in LRU — otherwise a subsequent /user/{id} single-endpoint hit would serve the partial  - \\
            // - profile forever (no banner). LRU is reserved for FULL Discord-sourced profiles; the     - \\
            // - DB lookup runs again on every batch (~10ms, cheap) which is fine. when the single        - \\
            // - endpoint or a future batch path actually fetches from Discord, the full profile lands    - \\
            // - in LRU and subsequent batches will hit that instead of falling through to DB again.       - \\
            const body = __build_response_from_db(id, __r.discord_username, __r.discord_avatar)
            __ready.push({ id, body })
            __db_hits++
          } else {
            __post_db_misses.push(id)
          }
        }
      } catch (e) {
        console.log('[ - DISCORD_USERS_BATCH - ] DB cache lookup failed:', (e as Error).message)
        __post_db_misses.push(...__misses_after_lru)
      }
    }

    // - negative-cache layer: 404'd-in-the-last-hour ids skip Discord. - \\
    for (const id of __post_db_misses) {
      if (__is_neg_cached(id, __now)) {
        __ready.push({ id, body: __build_response_unknown(id) })
        __neg_skipped++
      } else {
        __discord_misses.push(id)
      }
    }
  }

  // - M-1 fix: pre-check lockout before paying any Discord cost. lockout fires when caller hit the    - \\
  // - per-account miss limit 3× inside the rolling strike window (see __miss_strike_* helpers).      - \\
  const __locked_until = __miss_strike_check_lock(__caller_id)
  if (__locked_until > 0) {
    audit.audit_log({
      event   : 'auth.failure',
      metadata: { reason: 'discord_proxy_batch_locked', caller_id: __caller_id, locked_until: __locked_until },
    })
    return NextResponse.json(models.err_response('Too many lookups — try again later', 'RATE_LIMIT'), { status: 429, headers: hdrs })
  }

  // - per-account rate-limit: charge ONLY for Discord misses. cache-hit-only batches cost ~0.        - \\
  // - M-1 fix: tightened 1500→300 per 5min. legitimate dashboard browsing rarely sees >50 misses per - \\
  // - 5min thanks to LRU+DB cache; anything beyond that is dumping pattern.                            - \\
  if (__discord_misses.length > 0) {
    const __per_acct_rl = rate_limit.check_rate_limit(
      rate_limit.rl_key_credential('discord_users_batch', __caller_id),
      5 * 60 * 1000,
      300,
      __discord_misses.length,
    )
    if (!__per_acct_rl.allowed) {
      const __strike = __miss_strike_record(__caller_id)
      audit.audit_log({
        event   : 'auth.failure',
        metadata: {
          reason         : 'discord_proxy_batch_per_account_rate_limit',
          caller_id      : __caller_id,
          discord_misses : __discord_misses.length,
          db_hits        : __db_hits,
          lru_hits       : __lru_hits,
          neg_skipped    : __neg_skipped,
          force_refresh  : __force_refresh,
          locked_until   : __strike.locked_until,
        },
      })
      return NextResponse.json(models.err_response('Rate limit exceeded', 'RATE_LIMIT'), { status: 429, headers: hdrs })
    }
  }

  // - phase 2: streaming. open a ReadableStream and emit one JSON line per resolved/failed id.    - \\
  // - cache + DB + neg hits get flushed first (instant), then Discord-fetched results trickle in. - \\
  const __stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const __enc      = new TextEncoder()
      let   __closed   = false
      const __emit = (obj: unknown) => {
        if (__closed) return
        try {
          controller.enqueue(__enc.encode(JSON.stringify(obj) + '\n'))
        } catch {
          // - client disconnected mid-stream; any subsequent enqueue would throw the same. mark - \\
          // - closed so the rest of the work doesn't keep formatting unused bytes.               - \\
          __closed = true
        }
      }

      // - emit every "fast" hit immediately (LRU + DB + neg-cache synthetics). - \\
      for (const __r of __ready) {
        if (__closed) break
        __emit({ id: __r.id, user: __r.body })
      }

      // - Discord-fetch loop. chunked fan-out (same 10 / 100ms cadence as before) but each settled - \\
      // - promise emits its own line via .then inside the wrapper, so the client sees results as    - \\
      // - they arrive rather than waiting for the full Promise.allSettled.                            - \\
      let __discord_ok = 0
      let __fail_404   = 0
      let __fail_429   = 0
      let __fail_other = 0

      if (__discord_misses.length > 0 && !__closed) {
        // - chunk size bumped 10→50 + pause removed. earlier tight chunking added artificial latency - \\
        // - on batches that Discord could've absorbed in a single burst (per-token bucket holds ~10 - \\
        // - + 5 bots rotation = 50 in flight is comfortable). for 15-id batches this now completes   - \\
        // - in one chunk × ~500ms instead of 2 chunks × ~600ms + 100ms pause.                         - \\
        // - per-id retry handling inside __fetch_discord_user already backs off when a token bucket   - \\
        // - gets squeezed, so we don't need an outer pause to "let buckets refill".                    - \\
        const __CHUNK_SIZE = 50
        for (let __i = 0; __i < __discord_misses.length; __i += __CHUNK_SIZE) {
          if (__closed) break
          const __slice = __discord_misses.slice(__i, __i + __CHUNK_SIZE)
          // - launch chunk concurrently. each promise emits its own line in .then/.catch so the   - \\
          // - client renders results as they arrive within the chunk (not strictly in submit order). - \\
          await Promise.allSettled(__slice.map(async id => {
            try {
              const u    = await __fetch_discord_user(id)
              const body = __build_response(u)
              __cache_put(id, { body, expires: __now + __cache_ttl_ms })
              __discord_ok++
              void __reconcile_users_cache(id, body.username as string, body.avatar_url as string)
              __emit({ id, user: body })
            } catch (e) {
              const __msg    = (e as Error)?.message ?? 'unknown'
              const __status = /Discord API (\d{3})/.exec(__msg)?.[1]
              if (__status === '404') {
                __neg_cache_put(id, __now)
                const body = __build_response_unknown(id)
                __fail_404++
                __emit({ id, user: body })   // - synthetic, treated by client like any other resolved - \\
              } else {
                if (__status === '429') __fail_429++
                else                    __fail_other++
                console.log('[ - DISCORD_USERS_BATCH - ] miss for', id, ':', __msg)
                __emit({ id, error: __msg })
              }
            }
          }))
        }
      }

      // - aggregate log at end-of-stream so the diagnostic info matches a complete pass. - \\
      console.log(
        `[ - DISCORD_USERS_BATCH - ] caller=${__caller_id.slice(0, 8)}… ` +
        `total=${__ids.length} ` +
        `lru=${__lru_hits} ` +
        `db=${__db_hits} ` +
        `neg=${__neg_skipped + __fail_404} ` +
        `discord_ok=${__discord_ok} ` +
        `fail_404=${__fail_404} fail_429=${__fail_429} fail_other=${__fail_other}` +
        (__force_refresh ? ' force_refresh=true' : ''),
      )

      try { controller.close() } catch { /* already closed */ }
    },
    cancel() {
      // - client disconnected; the start() loop catches enqueue errors via __closed and exits. - \\
    },
  })

  return new Response(__stream, {
    status : 200,
    headers: {
      ...hdrs,
      'Content-Type'        : 'application/x-ndjson; charset=utf-8',
      'Cache-Control'       : 'no-cache',
      'X-Accel-Buffering'   : 'no',  // - disable nginx buffering if reverse-proxied - \\
    },
  })

}
