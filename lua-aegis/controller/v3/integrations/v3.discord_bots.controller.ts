import { NextRequest, NextResponse }          from 'next/server'
import { createHash }                         from 'node:crypto'
import { discord_guild_icon_url }             from '@/lib/discord_avatar'
import * as jose                              from 'jose'
import * as rate_limit                        from '@core/security/rateLimit'
import * as middleware                        from '@core/security/requestGuard'
import * as models                            from '@/models'
import * as env                               from '@/lib/env'
import { __rl_api_public }                    from '@/lib/constants'
import { bot_guild_configs_by_account,
         bot_guild_configs_by_guild_ids,
         bot_guild_config_upsert,
         type bot_guild_config_row }          from '@core/database/dal/bot_guild_configs'
import { account_by_id }                       from '@core/database/dal/accounts'
import { get_valid_user_token }                from '@core/integrations/discord_user_token'
import { encrypt_discord_token }              from '@core/security/discord_token_cipher'

// - dashboard-facing: list Discord guilds where user + lua-aegis-user-bot share access. detection - \\
// - is OAuth-driven (scope=guilds), not DB-driven — we INTERSECT user's guilds with the bot's      - \\
// - guild list. unbound shared guilds get auto-bound to the calling account (eliminates /login).    - \\
// - guilds bound to ANOTHER account return as status='conflict' (read-only in UI).                  - \\

// !!! BOT GUILD CACHE — list of guilds the bot itself is in, refreshed every 5 min !!! \\

interface bot_guild_meta { id: string; name: string; icon: string | null }

let   __bot_guilds_cache    : Map<string, bot_guild_meta> | null = null
let   __bot_guilds_expires  : number                              = 0
const __bot_guilds_ttl_ms   = 5 * 60 * 1000                        // - 5min; the explicit Rescan button (force_fresh) busts it for just-invited servers - \\
const __bot_guilds_max_pages = 10                                  // - hard cap = 2000 guilds total - \\

/**
 * @description fetch bot's own guild list via Discord API with bot token. paginates ?after= up to
 *   __bot_guilds_max_pages (10 → 2000 guilds). result cached module-wide for 5 min.
 * @returns {Promise<Map<string, bot_guild_meta>>}
 */
async function __load_bot_guilds(force_fresh = false): Promise<Map<string, bot_guild_meta>> {

  const now = Date.now()
  if (!force_fresh && __bot_guilds_cache && __bot_guilds_expires > now) return __bot_guilds_cache

  // - use the lua-aegis-user-bot's token (the bot that actually gets invited + handles /set_panel etc). - \\
  // - DISCORD_BOT_TOKEN is the legacy profile-fetch token for v3.discord_user — different bot, would    - \\
  // - return guild list that doesn't match the user-bot's actual presence.                              - \\
  const bot_token = process.env.DISCORD_USER_BOT_TOKEN ?? process.env.DISCORD_BOT_TOKEN ?? ''
  if (!bot_token) {
    // - no bot token → empty intersection = no guilds shown - \\
    __bot_guilds_cache   = new Map()
    __bot_guilds_expires = now + __bot_guilds_ttl_ms
    return __bot_guilds_cache
  }

  const all = new Map<string, bot_guild_meta>()
  let   last_id: string | undefined = undefined

  for (let page = 0; page < __bot_guilds_max_pages; page++) {
    const url = new URL('https://discord.com/api/v10/users/@me/guilds')
    url.searchParams.set('limit', '200')
    if (last_id) url.searchParams.set('after', last_id)

    const res = await fetch(url.toString(), {
      headers: { authorization: `Bot ${bot_token}` },
      cache  : 'no-store',
    }).catch(() => null)

    if (!res || !res.ok) break

    const batch = await res.json().catch(() => null) as Array<{ id: string; name: string; icon: string | null }> | null
    if (!batch || batch.length === 0) break

    for (const g of batch) all.set(g.id, { id: g.id, name: g.name, icon: g.icon ?? null })

    if (batch.length < 200) break    // - last page - \\
    last_id = batch[batch.length - 1]?.id
    if (!last_id) break
  }

  __bot_guilds_cache   = all
  __bot_guilds_expires = now + __bot_guilds_ttl_ms
  return all

}

// !!! USER GUILD FETCH !!! \\

interface user_guild { id: string; name: string; icon: string | null; permissions: string; owner: boolean }

type fetch_user_guilds_result =
  | { kind: 'ok';        guilds: user_guild[]; from_cache: boolean }
  | { kind: 'regrant'    }                          // - 401/403: token revoked or scope missing - \\
  | { kind: 'transient'; status: number | null }   // - network error / rate limit / 5xx — caller surfaces an error, NOT a regrant - \\

// !!! USER GUILDS CACHE — per account_id, 60s. shields Discord's /users/@me/guilds rate limit !!! \\
// - Discord ratelimits this endpoint pretty aggressively (per-IP + per-token). caching here means     - \\
// - rapid page reloads / multi-tab usage don't burn the budget. on 429 we ALSO extend the cache       - \\
// - lifetime of the last known-good value to ride out the cooldown without flipping the page to        - \\
// - "Could not reach Discord". 60s feels right — guild membership doesn't change minute-to-minute.    - \\

interface __user_guilds_cache_entry { guilds: user_guild[]; expires: number }
const __user_guilds_cache = new Map<string, __user_guilds_cache_entry>()
const __user_guilds_cache_cap = 5_000
const __user_guilds_ttl_ms    = 60 * 1000

function __user_guilds_cache_put(key: string, guilds: user_guild[], ttl_ms: number = __user_guilds_ttl_ms): void {
  if (__user_guilds_cache.has(key)) __user_guilds_cache.delete(key)
  else if (__user_guilds_cache.size >= __user_guilds_cache_cap) {
    const __oldest = __user_guilds_cache.keys().next().value
    if (__oldest !== undefined) __user_guilds_cache.delete(__oldest)
  }
  __user_guilds_cache.set(key, { guilds, expires: Date.now() + ttl_ms })
}

/**
 * @description fetch the calling user's guild list (single page, up to 200) using their Discord OAuth
 *   access_token (scope=guilds). cached 60s per account; on 429 the cached value (if any) is served
 *   and its lifetime extended so the page stays usable through Discord rate-limit cooldowns.
 * @param {string} account_id - cache key (NOT sent to Discord)
 * @param {string} access_token
 * @returns {Promise<fetch_user_guilds_result>}
 */
async function __fetch_user_guilds(account_id: string, access_token: string): Promise<fetch_user_guilds_result> {

  const now    = Date.now()
  const cached = __user_guilds_cache.get(account_id)
  if (cached && cached.expires > now) return { kind: 'ok', guilds: cached.guilds, from_cache: true }

  let res: Response | null = null
  try {
    res = await fetch('https://discord.com/api/v10/users/@me/guilds?limit=200', {
      headers: { authorization: `Bearer ${access_token}` },
      cache  : 'no-store',
    })
  } catch {
    // - network failure: if we have a stale cache, serve it (better than blocking the page) - \\
    if (cached) return { kind: 'ok', guilds: cached.guilds, from_cache: true }
    return { kind: 'transient', status: null }
  }

  // - 401/403 = token rejected (revoked, expired without refresh, or scope no longer granted) → regrant - \\
  if (res.status === 401 || res.status === 403) return { kind: 'regrant' }

  // - 429 rate limit: extend cache lifetime if we have one, otherwise transient. Discord's Retry-After  - \\
  // - header tells us how long to back off; we cap at 5 min to avoid stale-state foot-guns.            - \\
  if (res.status === 429 && cached) {
    const retry_after_s = parseFloat(res.headers.get('retry-after') ?? '60')
    const ttl_ms        = Math.min(Math.max(retry_after_s, 30) * 1000, 5 * 60 * 1000)
    __user_guilds_cache_put(account_id, cached.guilds, ttl_ms)
    return { kind: 'ok', guilds: cached.guilds, from_cache: true }
  }

  // - other non-OK (429-without-cache, 5xx) = transient blip; do NOT flag as regrant - \\
  if (!res.ok) return { kind: 'transient', status: res.status }

  const body = await res.json().catch(() => null) as user_guild[] | null
  if (!Array.isArray(body)) return { kind: 'transient', status: res.status }

  __user_guilds_cache_put(account_id, body)
  return { kind: 'ok', guilds: body, from_cache: false }

}

// !!! OWNER PRIMARY GUILD (server tag) — best-effort, dashboard caption only !!! \\
// - Discord exposes a server's tag ONLY via a user's `primary_guild.tag` (not the guild object). so   - \\
// - to label the tag in the config UI we read the OWNER's own primary_guild: if they happen to wear   - \\
// - their server's tag, we surface it. otherwise null → UI falls back to generic "the server tag".    - \\
// - needs the `identify` scope; degrades to null on any failure. cached 60s per account.              - \\

interface owner_primary_guild { guild_id: string; tag: string }
interface __opg_cache_entry { value: owner_primary_guild | null; expires: number }
const __opg_cache  = new Map<string, __opg_cache_entry>()
const __opg_ttl_ms = 60 * 1000

/**
 * @description fetch the calling owner's `primary_guild` (identity) via their Discord OAuth token and
 *   return { guild_id, tag } only when they are actively wearing a server tag. best-effort: any failure
 *   (missing scope, 4xx/5xx, network) resolves to null so the caller never blocks on it. cached 60s.
 * @param {string} account_id - cache key
 * @param {string} access_token
 * @returns {Promise<owner_primary_guild | null>}
 */
async function __fetch_owner_primary_guild(account_id: string, access_token: string): Promise<owner_primary_guild | null> {

  const now    = Date.now()
  const cached = __opg_cache.get(account_id)
  if (cached && cached.expires > now) return cached.value

  let value: owner_primary_guild | null = null
  try {
    const res = await fetch('https://discord.com/api/v10/users/@me', {
      headers: { authorization: `Bearer ${access_token}` },
      cache  : 'no-store',
    })
    if (res.ok) {
      const body = await res.json().catch(() => null) as {
        primary_guild?: { identity_guild_id?: string | null; identity_enabled?: boolean | null; tag?: string | null } | null
      } | null
      const pg = body?.primary_guild
      if (pg && pg.identity_enabled === true && pg.identity_guild_id && pg.tag) {
        value = { guild_id: pg.identity_guild_id, tag: pg.tag }
      }
    }
  } catch {
    value = null
  }

  __opg_cache.set(account_id, { value, expires: now + __opg_ttl_ms })
  return value

}

// !!! MANAGE_GUILD PERMISSION FILTER !!! \\

const __MANAGE_GUILD = 1n << 5n     // - Discord permission flag 0x20 - \\

/**
 * @description true when the user has the MANAGE_GUILD permission for this guild — either as owner
 *   or via role bitfield. permissions is a stringified bigint so we parse and bit-test in BigInt-land.
 * @param {user_guild} g
 * @returns {boolean}
 */
function __has_admin(g: user_guild): boolean {
  if (g.owner) return true
  try {
    return (BigInt(g.permissions) & __MANAGE_GUILD) !== 0n
  } catch {
    return false
  }
}

// !!! AUTO-BIND HELPER !!! \\

/**
 * @description insert or refresh a bot_guild_configs row for the calling account. sets api_key_hash +
 *   api_key_ciphertext so the lua-aegis-user-bot can still authenticate to /api/v3/me/* endpoints
 *   using the same persisted credentials it gets from `/login`. idempotent: re-upserts the row each
 *   time the OAuth sweep finds an unbound shared guild.
 * @param {string} guild_id
 * @param {string} account_id
 * @param {string} api_key - plaintext dashboard api_key from accounts.api_key
 */
async function __auto_bind(guild_id: string, account_id: string, api_key: string): Promise<void> {

  const api_key_hash       = createHash('sha256').update(api_key).digest('hex')
  const api_key_ciphertext = encrypt_discord_token(api_key)    // - reuses AES-256-GCM with BOT_API_KEY_SECRET master key (same as bot's __encrypt_api_key) - \\

  await bot_guild_config_upsert(guild_id, {
    account_id,
    api_key_hash,
    api_key_ciphertext,
  })

}

// !!! HANDLER !!! \\

interface bot_entry {
  guild_id      : string
  guild_name    : string
  guild_icon_url: string | null
  status        : 'bound' | 'conflict'
  project_uuid  : string | null
  panel_set     : boolean
  connected_at  : string | null
}

/**
 * @description GET /api/v3/integrations/discord/bots
 *   OAuth-based detection: intersects user's guilds (Discord OAuth, scope=guilds) with the bot's
 *   guilds, filters by user MANAGE_GUILD permission, auto-binds unbound shared guilds to the user's
 *   account. returns regrant_required=true when the user's OAuth token is missing/revoked — frontend
 *   then surfaces a "Sign in again to grant access" banner.
 * @param {NextRequest} req
 * @returns {NextResponse} 200 { bot_application_id, guilds, regrant_required } | 401 | 429 | 500
 */
export async function handle_discord_bots(req: NextRequest): Promise<NextResponse> {

  const ip   = middleware.get_client_ip(req)
  const rl   = rate_limit.check_rate_limit(`integ:discord:bots:${ip}`, __rl_api_public.window_ms, __rl_api_public.max)
  const hdrs = rate_limit.rate_limit_headers(__rl_api_public.max, rl.remaining, rl.reset_ms)
  if (!rl.allowed) {
    return NextResponse.json(models.err_response('Rate limit exceeded', 'RATE_LIMIT'), { status: 429, headers: hdrs })
  }

  // - resolve account from session cookie - \\
  const token = req.cookies.get('__atmc__sess__')?.value
  if (!token) {
    return NextResponse.json(models.err_response('Unauthorized', 'UNAUTHORIZED'), { status: 401, headers: hdrs })
  }

  let account_id: string
  try {
    const secret      = new TextEncoder().encode(env.req_secret('JWT_SECRET', 'dev-secret-change-me'))
    const { payload } = await jose.jwtVerify(token, secret, { algorithms: ['HS256'] })
    account_id        = payload.sub as string
  } catch {
    return NextResponse.json(models.err_response('Invalid session', 'UNAUTHORIZED'), { status: 401, headers: hdrs })
  }

  // - the "Add to Discord" invite URL needs the USER-BOT's client_id (the bot we actually invite), - \\
  // - NOT DISCORD_CLIENT_ID which is the dashboard's OAuth auth app. confusing these causes Discord  - \\
  // - to either show user-install for the wrong app, or "Integration requires code grant" errors.    - \\
  const bot_application_id = process.env.DISCORD_USER_BOT_CLIENT_ID ?? null

  // - require account to exist + have api_key (for auto-bind to populate ciphertext) - \\
  const account = await account_by_id(account_id).catch(() => null)
  if (!account || !account.api_key) {
    return NextResponse.json(
      models.err_response('Account record missing API key', 'INTERNAL'),
      { status: 500, headers: hdrs },
    )
  }

  // - fetch user's OAuth token; missing → user needs to re-sign-in with extended scope - \\
  const user_token = await get_valid_user_token(account_id)
  if (!user_token) {
    return NextResponse.json(
      models.ok_response({
        bot_application_id,
        guilds           : [] as bot_entry[],
        regrant_required : true,
      }),
      { status: 200, headers: hdrs },
    )
  }

  // - ?rescan=1 forces fresh fetches (busts both the bot guilds + user guilds caches). frontend uses - \\
  // - it on the explicit Rescan button so a user who just invited the bot sees it without waiting   - \\
  // - 30s for the cache to expire.                                                                    - \\
  const force_fresh = req.nextUrl.searchParams.get('rescan') === '1'
  if (force_fresh) {
    __user_guilds_cache.delete(account_id)
    __opg_cache.delete(account_id)
  }

  // - fetch user's guilds via OAuth + bot's guilds + owner's primary_guild (tag) in parallel - \\
  const [user_guilds_result, bot_guilds, owner_pg] = await Promise.all([
    __fetch_user_guilds(account_id, user_token.access_token),
    __load_bot_guilds(force_fresh),
    __fetch_owner_primary_guild(account_id, user_token.access_token),
  ])

  // - 401/403 from Discord = token actually rejected; regrant flow legit. - \\
  if (user_guilds_result.kind === 'regrant') {
    return NextResponse.json(
      models.ok_response({
        bot_application_id,
        guilds           : [] as bot_entry[],
        regrant_required : true,
      }),
      { status: 200, headers: hdrs },
    )
  }

  // - transient blip (network, 429, 5xx) — surface as a real error so the UI shows "try again",   - \\
  // - NOT a regrant banner. previously this flickered the regrant banner on every Discord hiccup. - \\
  if (user_guilds_result.kind === 'transient') {
    console.log('[ - DISCORD_BOTS - ] user_guilds transient failure status=', user_guilds_result.status)
    return NextResponse.json(
      models.err_response("Discord didn't respond. Try again in a moment.", 'DISCORD_UNAVAILABLE'),
      { status: 502, headers: hdrs },
    )
  }

  // - intersect: user's admin guilds ∩ bot's guilds. result.guilds is either fresh or cached. - \\
  const shared = user_guilds_result.guilds.filter(g => __has_admin(g) && bot_guilds.has(g.id))

  // - resolve existing bindings for the shared set - \\
  let existing_rows: bot_guild_config_row[]
  try {
    existing_rows = await bot_guild_configs_by_account(account_id)
  } catch (e) {
    console.log('[ - DISCORD_BOTS - ] DAL fetch existing bindings failed:', (e as Error).message)
    existing_rows = []
  }
  const existing_for_user = new Map(existing_rows.map(r => [r.guild_id, r]))

  // - for guilds NOT in user's bindings, check if anyone ELSE binds them (conflict detection).     - \\
  // - ONE batched `WHERE guild_id IN (...)` query instead of N per-guild lookups. a guild_id absent - \\
  // - from the result has no row at all = truly unbound.                                            - \\
  const __unbound_ids = shared.filter(g => !existing_for_user.has(g.id)).map(g => g.id)
  let conflict_rows: bot_guild_config_row[] = []
  try {
    conflict_rows = await bot_guild_configs_by_guild_ids(__unbound_ids)
  } catch (e) {
    console.log('[ - DISCORD_BOTS - ] conflict batch fetch failed:', (e as Error).message)
  }
  const conflict_map = new Map(conflict_rows.map(r => [r.guild_id, r]))

  // - auto-bind: guilds where user is admin + bot present + no existing row at all - \\
  const to_bind = shared.filter(g => {
    if (existing_for_user.has(g.id))             return false   // - already bound to this account - \\
    const other = conflict_map.get(g.id) ?? null
    return other == null                                       // - bind only when truly unbound - \\
  })

  await Promise.all(
    to_bind.map(g => __auto_bind(g.id, account_id, account.api_key!).catch(e => {
      console.log(`[ - DISCORD_BOTS - ] auto-bind failed for guild ${g.id}:`, (e as Error).message)
    })),
  )

  // - re-fetch bindings ONLY if auto-bind actually wrote something. the common warm path (every shared - \\
  // - guild already bound → to_bind empty) reuses existing_rows and skips a second full account query.  - \\
  let final_rows: bot_guild_config_row[] = existing_rows
  if (to_bind.length > 0) {
    try {
      final_rows = await bot_guild_configs_by_account(account_id)
    } catch {
      final_rows = existing_rows
    }
  }
  const final_for_user = new Map(final_rows.map(r => [r.guild_id, r]))

  // - build response: one entry per shared guild, status + metadata - \\
  const guilds: bot_entry[] = shared.map(g => {
    const my_row    = final_for_user.get(g.id) ?? null
    const conflict  = !my_row && conflict_map.get(g.id) != null
    const icon_url  = discord_guild_icon_url(g.id, g.icon)

    return {
      guild_id      : g.id,
      guild_name    : g.name,
      guild_icon_url: icon_url,
      status        : conflict ? 'conflict' : 'bound',
      project_uuid  : my_row?.project_uuid ?? null,
      panel_set     : my_row?.panel_channel_id != null && my_row?.panel_message_id != null,
      connected_at  : my_row?.created_at ?? null,
    }
  })

  return NextResponse.json(
    models.ok_response({
      bot_application_id,
      guilds,
      regrant_required: false,
      // - { guild_id, tag } when the owner is wearing a server tag, else null. UI matches guild_id - \\
      // - against the selected server to decide whether to show the real tag or generic copy.       - \\
      owner_primary_guild: owner_pg,
    }),
    { status: 200, headers: hdrs },
  )

}
