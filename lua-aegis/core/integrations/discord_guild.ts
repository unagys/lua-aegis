// - dashboard-side helpers to fetch guild metadata (channels, roles, message delete) from Discord. - \\
// - all calls use the bot token (DISCORD_BOT_TOKEN / DISCORD_BOT_TOKEN_1). bot must be in the guild. - \\
// - responses are short-lived cached (60s) by guild_id to keep Discord rate limits comfortable.       - \\

interface __cache_entry<T> { data: T; expires: number }

function __pick_bot_token(): string {
  // - prefer lua-aegis-user-bot's token (the bot actually in the customer guild). fallback to the   - \\
  // - legacy DISCORD_BOT_TOKEN for backward compat, but if the legacy one is a different bot the    - \\
  // - guild channel/role list calls return 403 (bot not in guild).                                   - \\
  return process.env.DISCORD_USER_BOT_TOKEN ?? process.env.DISCORD_BOT_TOKEN ?? ''
}

export type discord_member_state = 'member' | 'not_member' | 'unavailable'

const __member_cache  = new Map<string, __cache_entry<discord_member_state>>()
const __member_ttl_ms = 2 * 60 * 1000

/**
 * @description check whether a Discord user is currently a member of a guild using the configured
 *   user-bot token. returns unavailable when the bot token, guild access, or Discord API is not
 *   available so callers can fail closed with a clear message.
 * @param {string} guild_id
 * @param {string} user_id
 * @returns {Promise<discord_member_state>}
 */
export async function check_guild_member(guild_id: string, user_id: string): Promise<discord_member_state> {

  const key    = `${guild_id}:${user_id}`
  const now    = Date.now()
  const cached = __member_cache.get(key)
  if (cached && cached.expires > now) return cached.data

  const token = __pick_bot_token()
  if (!token) return 'unavailable'

  const res = await fetch(`https://discord.com/api/v10/guilds/${guild_id}/members/${user_id}`, {
    headers: { authorization: `Bot ${token}` },
    cache  : 'no-store',
  }).catch(() => null)

  const state: discord_member_state =
    res?.status === 200 ? 'member'
    : res?.status === 404 ? 'not_member'
    : 'unavailable'

  __member_cache.set(key, {
    data   : state,
    expires: now + (state === 'member' ? __member_ttl_ms : 30 * 1000),
  })
  return state

}

// !!! AUTO-JOIN (OAuth guilds.join) !!! \\

const __invite_guild_cache = new Map<string, { id: string | null; expires: number }>()

/**
 * @description resolve a Discord invite code → its guild id (GET /invites/{code}). tolerates a full
 *   discord.gg/<code> url. cached 1h (the mapping is stable); returns null when the invite is invalid
 *   or Discord is unreachable.
 * @param {string} invite_code
 * @returns {Promise<string | null>}
 */
export async function resolve_invite_guild_id(invite_code: string): Promise<string | null> {

  const __code = invite_code.trim().replace(/^.*\//, '')
  if (!__code) return null

  const now    = Date.now()
  const cached = __invite_guild_cache.get(__code)
  if (cached && cached.expires > now) return cached.id

  const res  = await fetch(`https://discord.com/api/v10/invites/${encodeURIComponent(__code)}`, { cache: 'no-store', signal: AbortSignal.timeout(4000) }).catch(() => null)
  const json = res && res.ok ? await res.json().catch(() => null) as { guild?: { id?: string } } | null : null
  const id   = typeof json?.guild?.id === 'string' ? json.guild.id : null

  __invite_guild_cache.set(__code, { id, expires: now + (id ? 60 * 60 * 1000 : 60 * 1000) })
  return id

}

/**
 * @description add a user to a guild via OAuth (PUT /guilds/{guild}/members/{user}) using the bot token
 *   + the user's access_token (which MUST carry the `guilds.join` scope). best-effort: returns true on
 *   success / already-a-member, false otherwise — callers never block sign-in on a join failure. the bot
 *   must be in the guild with the Create Invite permission for Discord to accept the add.
 * @param {string} guild_id
 * @param {string} user_id
 * @param {string} access_token - the user's OAuth access token (guilds.join scope)
 * @returns {Promise<boolean>}
 */
export async function add_guild_member(guild_id: string, user_id: string, access_token: string): Promise<boolean> {

  const token = __pick_bot_token()
  if (!token || !guild_id || !user_id || !access_token) return false

  const res = await fetch(`https://discord.com/api/v10/guilds/${guild_id}/members/${encodeURIComponent(user_id)}`, {
    method : 'PUT',
    headers: { authorization: `Bot ${token}`, 'content-type': 'application/json' },
    body   : JSON.stringify({ access_token }),
    cache  : 'no-store',
    signal : AbortSignal.timeout(4000),
  }).catch(() => null)

  // - 201 = added, 204 = already a member. 403 (bot lacks perms / not in guild) / other = failed. - \\
  return res?.status === 201 || res?.status === 204

}

// !!! SERVER TAG (primary_guild identity) !!! \\

export type discord_tag_state = 'wearing' | 'not_wearing' | 'unavailable'

const __tag_cache  = new Map<string, __cache_entry<discord_tag_state>>()
const __tag_ttl_ms = 2 * 60 * 1000

/**
 * @description check whether a Discord user is currently wearing a specific server's tag — i.e. that
 *   server is their `primary_guild` and the tag is enabled. reads GET /users/{id} (public profile,
 *   includes primary_guild) with the bot token. wearing a tag implies membership, so this is a
 *   stronger gate than check_guild_member. returns unavailable on token/API failure so callers fail
 *   closed with a clear message.
 * @param {string} guild_id
 * @param {string} user_id
 * @returns {Promise<discord_tag_state>}
 */
export async function check_server_tag(guild_id: string, user_id: string): Promise<discord_tag_state> {

  const key    = `${guild_id}:${user_id}`
  const now    = Date.now()
  const cached = __tag_cache.get(key)
  if (cached && cached.expires > now) return cached.data

  const token = __pick_bot_token()
  if (!token) return 'unavailable'

  const res = await fetch(`https://discord.com/api/v10/users/${user_id}`, {
    headers: { authorization: `Bot ${token}` },
    cache  : 'no-store',
  }).catch(() => null)

  if (!res || !res.ok) {
    __tag_cache.set(key, { data: 'unavailable', expires: now + 30 * 1000 })
    return 'unavailable'
  }

  const body = await res.json().catch(() => null) as {
    primary_guild?: { identity_guild_id?: string | null; identity_enabled?: boolean | null } | null
  } | null

  const pg      = body?.primary_guild
  const wearing = !!pg && pg.identity_guild_id === guild_id && pg.identity_enabled === true
  const state: discord_tag_state = wearing ? 'wearing' : 'not_wearing'

  __tag_cache.set(key, {
    data   : state,
    expires: now + (wearing ? __tag_ttl_ms : 30 * 1000),
  })
  return state

}

// !!! CHANNELS !!! \\

export interface discord_channel { id: string; name: string; type: number; position: number; parent_id: string | null }

const __channels_cache  = new Map<string, __cache_entry<discord_channel[]>>()
const __channels_ttl_ms = 60 * 1000

/**
 * @description fetch text-capable channels (type 0 = GUILD_TEXT, 5 = GUILD_ANNOUNCEMENT) for the Manage
 *   page's mod log channel dropdown. cached 60s per guild. returns empty array on auth/network failure.
 * @param {string} guild_id
 * @returns {Promise<discord_channel[]>}
 */
export async function fetch_guild_channels(guild_id: string): Promise<discord_channel[]> {

  const now    = Date.now()
  const cached = __channels_cache.get(guild_id)
  if (cached && cached.expires > now) return cached.data

  const token = __pick_bot_token()
  if (!token) return []

  const res = await fetch(`https://discord.com/api/v10/guilds/${guild_id}/channels`, {
    headers: { authorization: `Bot ${token}` },
    cache  : 'no-store',
  }).catch(() => null)

  if (!res || !res.ok) return []

  const body = await res.json().catch(() => null) as Array<{ id: string; name: string; type: number; position: number; parent_id: string | null }> | null
  if (!Array.isArray(body)) return []

  // - keep only text + announcement channels for mod log; sorted by Discord's position then name - \\
  const filtered = body
    .filter(c => c.type === 0 || c.type === 5)
    .sort((a, b) => a.position - b.position || a.name.localeCompare(b.name))
    .map(c => ({ id: c.id, name: c.name, type: c.type, position: c.position, parent_id: c.parent_id }))

  __channels_cache.set(guild_id, { data: filtered, expires: now + __channels_ttl_ms })
  return filtered

}

// !!! ROLES !!! \\

export interface discord_role { id: string; name: string; color: number; position: number; managed: boolean }

const __roles_cache  = new Map<string, __cache_entry<discord_role[]>>()
const __roles_ttl_ms = 60 * 1000

/**
 * @description fetch assignable roles for the Manage page's manager/buyer role dropdowns. cached 60s.
 *   filters out @everyone (id == guild_id) and managed roles (e.g., Nitro Boost, integrations).
 * @param {string} guild_id
 * @returns {Promise<discord_role[]>}
 */
export async function fetch_guild_roles(guild_id: string): Promise<discord_role[]> {

  const now    = Date.now()
  const cached = __roles_cache.get(guild_id)
  if (cached && cached.expires > now) return cached.data

  const token = __pick_bot_token()
  if (!token) return []

  const res = await fetch(`https://discord.com/api/v10/guilds/${guild_id}/roles`, {
    headers: { authorization: `Bot ${token}` },
    cache  : 'no-store',
  }).catch(() => null)

  if (!res || !res.ok) return []

  const body = await res.json().catch(() => null) as Array<{ id: string; name: string; color: number; position: number; managed: boolean }> | null
  if (!Array.isArray(body)) return []

  // - drop @everyone (id == guild_id) and managed/system roles; sort highest position first - \\
  const filtered = body
    .filter(r => r.id !== guild_id && !r.managed && r.name !== '@everyone')
    .sort((a, b) => b.position - a.position)
    .map(r => ({ id: r.id, name: r.name, color: r.color, position: r.position, managed: r.managed }))

  __roles_cache.set(guild_id, { data: filtered, expires: now + __roles_ttl_ms })
  return filtered

}

// !!! GUILD INFO (name + icon) !!! \\

export interface guild_info_data {
  id  : string
  name: string
  icon: string | null
}

const __guild_info_cache  = new Map<string, __cache_entry<guild_info_data | null>>()
const __guild_info_ttl_ms = 5 * 60 * 1000

/**
 * @description fetch the guild's basic identity (name + icon hash) for the dashboard header.
 *   uses GET /guilds/{id} with the bot token. cached 5 min per guild. returns null on failure
 *   (controller falls back to a generic phrasing).
 * @param {string} guild_id
 * @returns {Promise<guild_info_data | null>}
 */
export async function fetch_guild_info(guild_id: string): Promise<guild_info_data | null> {

  const now    = Date.now()
  const cached = __guild_info_cache.get(guild_id)
  if (cached && cached.expires > now) return cached.data

  const token = __pick_bot_token()
  if (!token) return null

  const res = await fetch(`https://discord.com/api/v10/guilds/${guild_id}`, {
    headers: { authorization: `Bot ${token}` },
    cache  : 'no-store',
  }).catch(() => null)

  if (!res || !res.ok) {
    __guild_info_cache.set(guild_id, { data: null, expires: now + 30 * 1000 })
    return null
  }

  const body = await res.json().catch(() => null) as { id?: string; name?: string; icon?: string | null } | null
  if (!body?.id || !body.name) return null

  const data: guild_info_data = { id: body.id, name: body.name, icon: body.icon ?? null }
  __guild_info_cache.set(guild_id, { data, expires: now + __guild_info_ttl_ms })
  return data

}

// !!! BOT MEMBER (per-guild profile) !!! \\

export interface bot_member_data {
  user_id : string
  avatar  : string | null     // - per-guild avatar hash, null when using global default - \\
  banner  : string | null
  nick    : string | null
  roles   : string[]          // - role IDs the bot holds in this guild; drives the assignable-role filter - \\
}

const __bot_member_cache  = new Map<string, __cache_entry<bot_member_data | null>>()
const __bot_member_ttl_ms = 60 * 1000

/**
 * @description fetch the bot's per-guild member profile (avatar/banner/nick). uses GET /guilds/{id}/
 *   members/{bot_user_id} — the /members/@me path is only valid for PATCH (Modify Current Member); the
 *   GET form needs an explicit user id. resolves bot user id from DISCORD_USER_BOT_CLIENT_ID. cached
 *   60s per guild; bust via invalidate_bot_member_cache after a PATCH so reload returns fresh data.
 * @param {string} guild_id
 * @returns {Promise<bot_member_data | null>}
 */
export async function fetch_bot_member(guild_id: string): Promise<bot_member_data | null> {

  const now    = Date.now()
  const cached = __bot_member_cache.get(guild_id)
  if (cached && cached.expires > now) return cached.data

  const bot_user_id = process.env.DISCORD_USER_BOT_CLIENT_ID
  const token       = __pick_bot_token()
  if (!bot_user_id || !token) return null

  const res = await fetch(`https://discord.com/api/v10/guilds/${guild_id}/members/${bot_user_id}`, {
    headers: { authorization: `Bot ${token}` },
    cache  : 'no-store',
  }).catch(() => null)

  if (!res || !res.ok) {
    // - cache null briefly so we don't hammer Discord on a broken state, but expire fast so retries succeed - \\
    __bot_member_cache.set(guild_id, { data: null, expires: now + 10 * 1000 })
    return null
  }

  const body = await res.json().catch(() => null) as {
    user  ?: { id: string }
    avatar?: string | null
    banner?: string | null
    nick  ?: string | null
    roles ?: string[]
  } | null
  if (!body || !body.user) return null

  const data: bot_member_data = {
    user_id: body.user.id,
    avatar : body.avatar ?? null,
    banner : body.banner ?? null,
    nick   : body.nick   ?? null,
    roles  : Array.isArray(body.roles) ? body.roles : [],
  }
  __bot_member_cache.set(guild_id, { data, expires: now + __bot_member_ttl_ms })
  return data

}

/**
 * @description bust the cache for a guild — called after PATCHing the bot's member profile so the next
 *   detail fetch returns fresh values instead of the 60s-stale cached row.
 * @param {string} guild_id
 */
export function invalidate_bot_member_cache(guild_id: string): void {
  __bot_member_cache.delete(guild_id)
}

// !!! BOT APPLICATION (description / about) !!! \\

export interface bot_application_data {
  id         : string
  description: string
}

let   __bot_app_cache  : __cache_entry<bot_application_data | null> | null = null
const __bot_app_ttl_ms = 5 * 60 * 1000

/**
 * @description fetch the bot's application metadata (currently just description = the bot's "About Me"
 *   that shows in its Discord profile). cached 5 min. Discord doesn't expose a per-guild bio for bots,
 *   so this is the closest "current bio" we can surface in the dashboard.
 * @returns {Promise<bot_application_data | null>}
 */
export async function fetch_bot_application(): Promise<bot_application_data | null> {

  const now = Date.now()
  if (__bot_app_cache && __bot_app_cache.expires > now) return __bot_app_cache.data

  const token = __pick_bot_token()
  if (!token) return null

  const res = await fetch('https://discord.com/api/v10/applications/@me', {
    headers: { authorization: `Bot ${token}` },
    cache  : 'no-store',
  }).catch(() => null)

  if (!res || !res.ok) {
    __bot_app_cache = { data: null, expires: now + 30 * 1000 }
    return null
  }

  const body = await res.json().catch(() => null) as { id?: string; description?: string } | null
  if (!body?.id) return null

  const data: bot_application_data = {
    id         : body.id,
    description: body.description ?? '',
  }
  __bot_app_cache = { data, expires: now + __bot_app_ttl_ms }
  return data

}

// !!! BOT USER (global profile — avatar/banner that show by default in every server) !!! \\

export interface bot_user_data {
  id      : string
  username: string
  avatar  : string | null
  banner  : string | null
}

let   __bot_user_cache    : __cache_entry<bot_user_data | null> | null = null
const __bot_user_ttl_ms   = 5 * 60 * 1000

/**
 * @description fetch the bot's global user profile via GET /users/@me. result is the bot's default
 *   appearance (used as the fallback preview when no per-guild override is set). cached 5 minutes —
 *   bots don't change their global avatar often.
 * @returns {Promise<bot_user_data | null>}
 */
export async function fetch_bot_user(): Promise<bot_user_data | null> {

  const now = Date.now()
  if (__bot_user_cache && __bot_user_cache.expires > now) return __bot_user_cache.data

  const token = __pick_bot_token()
  if (!token) return null

  const res = await fetch('https://discord.com/api/v10/users/@me', {
    headers: { authorization: `Bot ${token}` },
    cache  : 'no-store',
  }).catch(() => null)

  if (!res || !res.ok) {
    __bot_user_cache = { data: null, expires: now + 30 * 1000 }
    return null
  }

  const body = await res.json().catch(() => null) as {
    id      ?: string
    username?: string
    avatar  ?: string | null
    banner  ?: string | null
  } | null
  if (!body?.id || !body.username) return null

  const data: bot_user_data = {
    id      : body.id,
    username: body.username,
    avatar  : body.avatar ?? null,
    banner  : body.banner ?? null,
  }
  __bot_user_cache = { data, expires: now + __bot_user_ttl_ms }
  return data

}

// !!! MESSAGE DELETE !!! \\

/**
 * @description best-effort delete of a Discord message via bot. used when removing a panel — silently
 *   ignores 404 (message already gone) or 403 (channel deleted / bot lost permission). caller
 *   continues with DB delete regardless of outcome.
 * @param {string} channel_id
 * @param {string} message_id
 * @returns {Promise<boolean>} true if delete succeeded (or message already gone)
 */
export async function delete_discord_message(channel_id: string, message_id: string): Promise<boolean> {

  const token = __pick_bot_token()
  if (!token) return false

  const res = await fetch(`https://discord.com/api/v10/channels/${channel_id}/messages/${message_id}`, {
    method : 'DELETE',
    headers: { authorization: `Bot ${token}` },
  }).catch(() => null)

  if (!res) return false
  return res.ok || res.status === 404
}
