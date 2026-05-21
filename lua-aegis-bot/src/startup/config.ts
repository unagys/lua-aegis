import { config } from 'dotenv'

config()

// - validate required env at startup - \\
function require_env(key: string): string {

  const val = process.env[key]
  if (!val) throw new Error(`[ - CONFIG - ] missing required env var: ${key}`)
  return val

}

function optional_env(key: string, fallback: string): string {

  return process.env[key] ?? fallback

}

export const cfg = {
  // - discord - \\
  discord_token   : require_env('DISCORD_TOKEN'),
  client_id       : require_env('CLIENT_ID'),
  guild_id        : optional_env('GUILD_ID', ''),

  // - lua-aegis api - \\
  aegis_base_url  : require_env('AEGIS_BASE_URL'),
  internal_api_key: require_env('INTERNAL_API_KEY'),
  jwt_secret      : require_env('JWT_SECRET'),

  // - bot admin sub (stored as owner_id in license key records) - \\
  bot_admin_uuid  : optional_env('BOT_ADMIN_UUID', '00000000-0000-0000-0000-000000000000'),

  // - dev mode - \\
  is_dev          : process.env.NODE_ENV === 'development',

  // - link button urls - \\
  url_faq         : optional_env('URL_FAQ',      'https://luaaegis.com/faq'),
  url_bot_invite  : optional_env('URL_BOT_INVITE','https://luaaegis.com/bot'),
  url_api_docs    : optional_env('URL_API_DOCS',  'https://luaaegis.com/docs'),
}
