import { config } from 'dotenv'

config()

// - env validation helpers — all required vars throw at boot so misconfig fails fast. - \\

/**
 * @description read a required env var, throwing if missing/empty
 * @param {string} key
 * @returns {string}
 */
function require_env(key: string): string {

  const val = process.env[key]
  if (!val) throw new Error(`[ - CONFIG - ] missing required env var: ${key}`)
  return val

}

/**
 * @description read an optional env var with a fallback
 * @param {string} key
 * @param {string} fallback
 * @returns {string}
 */
function optional_env(key: string, fallback: string): string {

  return process.env[key] ?? fallback

}

/**
 * @description read a required env var and validate it parses as a URL
 * @param {string} key
 * @returns {string}
 */
function require_url(key: string): string {

  const val = require_env(key)
  try { new URL(val) }
  catch { throw new Error(`[ - CONFIG - ] ${key} must be a valid URL, got "${val}"`) }
  return val

}

const __uuid_re = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * @description read an optional UUID env var with a fallback, validating the shape
 * @param {string} key
 * @param {string} fallback
 * @returns {string}
 */
function optional_uuid(key: string, fallback: string): string {

  const val = process.env[key] ?? fallback
  if (!__uuid_re.test(val)) throw new Error(`[ - CONFIG - ] ${key} must be a UUID, got "${val}"`)
  return val

}

// - guild scoping. GUILD_ID is the primary install guild; SUPPORT_GUILD_ID is the central staff  - \\
// - server (default 1155344062451290235) whose admins get cross-guild bot access. commands        - \\
// - register into both. de-duped + empties dropped so an unset/duplicate value can't double-       - \\
// - register or fall through to a global registration by accident.                                 - \\
const __guild_id         = optional_env('GUILD_ID', '')
const __support_guild_id = optional_env('SUPPORT_GUILD_ID', '1155344062451290235')

export const cfg = {
  // - discord - \\
  discord_token       : require_env('DISCORD_TOKEN'),
  client_id           : require_env('CLIENT_ID'),
  guild_id            : __guild_id,
  support_guild_id    : __support_guild_id,
  command_guild_ids   : Array.from(new Set([__guild_id, __support_guild_id].filter(Boolean))),

  // - lua-aegis api - \\
  aegis_base_url      : require_url('AEGIS_BASE_URL'),
  internal_api_key    : require_env('INTERNAL_API_KEY'),
  jwt_secret          : require_env('JWT_SECRET'),

  // - bot admin sub (stored as owner_id in license key records) - \\
  bot_admin_uuid      : optional_uuid('BOT_ADMIN_UUID', '00000000-0000-0000-0000-000000000000'),

  // - optional Discord channel for error reports; unset → console-only logging - \\
  error_log_channel_id: optional_env('ERROR_LOG_CHANNEL_ID', ''),

  // - ticket system settings live in src/shared/config/ticket.cfg (see ticket.config.ts), not env - \\

  // - dev mode - \\
  is_dev              : process.env.NODE_ENV === 'development',

  // - link button urls used in the /invite generate DM panel. defaults point at the canonical    - \\
  // - luaegis.net subdomains; override per-deploy via env if a staging instance needs different   - \\
  // - targets. previous defaults used a luaaegis.com typo + landed on pages that didn't exist.    - \\
  // - bot invite URL builds the user-bot's OAuth authorize link (permissions=8 = Administrator,   - \\
  // - matching the user-bot's runtime gate; see has_administrator in lua-aegis-user-bot).          - \\
  url_dashboard       : optional_env('URL_DASHBOARD',  'https://luaegis.net'),
  url_faq             : optional_env('URL_FAQ',        'https://docs.luaegis.net/docs/user-manual/faq'),
  url_bot_invite      : optional_env('URL_BOT_INVITE', 'https://discord.com/oauth2/authorize?client_id=1500834291129651200&permissions=8&scope=bot+applications.commands'),
  url_api_docs        : optional_env('URL_API_DOCS',   'https://docs.luaegis.net/docs/api-reference'),
}
