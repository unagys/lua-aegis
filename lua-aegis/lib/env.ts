// - lua-aegis environment helper — validates required env vars at startup - \\

/**
 * @description get a required env var, throw if missing
 * @param {string} key
 * @returns {string}
 */
function require_env(key: string): string {
  const value = process.env[key]
  if (!value) throw new Error(`Missing required env var: ${key}`)
  return value
}

/**
 * @description get an optional env var with a default fallback
 * @param {string} key
 * @param {string} fallback
 * @returns {string}
 */
function optional_env(key: string, fallback: string): string {
  return process.env[key] ?? fallback
}

/**
 * @description true when `u` is a LAN / loopback / private-net URL. these MUST NOT leak into prod
 *   build artifacts — a loader pinned to 192.168.x.x will try to call a customer's home router for
 *   /server/sync and /api/v9/* (security report 2026-05-25 was exactly this).
 * @param {string} u
 * @returns {boolean}
 */
function __is_local_url(u: string): boolean {
  try {
    const __h = new URL(u).hostname.toLowerCase()
    if (__h === 'localhost' || __h === '0.0.0.0' || __h === '[::1]' || __h === '::1') return true
    if (__h.startsWith('127.'))                                                       return true
    if (__h.startsWith('192.168.'))                                                   return true
    if (__h.startsWith('10.'))                                                        return true
    // - 172.16.0.0 – 172.31.255.255 - \\
    const __m = __h.match(/^172\.(\d{1,3})\./)
    if (__m && Number(__m[1]) >= 16 && Number(__m[1]) <= 31)                          return true
    return false
  } catch {
    return false
  }
}

/**
 * @description get a required public URL — throws in production if the env var is absent OR resolves
 *   to a LAN/loopback origin so a deploy can never silently advertise a private origin to clients
 *   (or bake one into the Luraph-obfuscated loader). dev keeps the fallback for local work.
 * @param {string} name - env var name
 * @param {string} dev_fallback - value used only in development when the var is not set
 * @returns {string}
 */
function require_url_in_prod(name: string, dev_fallback: string): string {
  const val = process.env[name]
  // - Next.js 16 page-data-collection workers spawn without inheriting .env vars, so a hard throw at - \\
  // - module load fails the entire build even when the var IS set for runtime. accept the fallback   - \\
  // - during build (NEXT_PHASE=phase-production-build); the same code re-evaluates at request time    - \\
  // - in the running server where process.env IS populated, and throws there if genuinely missing.    - \\
  const __build_phase = process.env.NEXT_PHASE === 'phase-production-build'
  const __is_prod     = process.env.NODE_ENV === 'production'
  if (val) {
    // - val set but pointing at a LAN/loopback host in prod = misconfigured deploy. fail fast at -\\
    // - server-start instead of silently shipping a loader pinned to a private origin.            -\\
    if (__is_prod && !__build_phase && __is_local_url(val)) {
      throw new Error(`[ - ENV - ] ${name} resolves to a LAN/loopback origin (${val}) — refuse to ship in production. set a public https origin.`)
    }
    return val
  }
  if (__build_phase) return dev_fallback
  if (__is_prod) {
    throw new Error(`[ - ENV - ] missing required url: ${name} — set the public https origin in production`)
  }
  return dev_fallback
}

// - known-weak fallback strings that have shipped historically. the strong-secret enforcement below - \\
// - refuses to return any of these in production EVEN IF the env var is set to one of them — so a    - \\
// - deploy that accidentally copies a dev .env file to prod fails fast instead of silently           - \\
// - downgrading crypto.                                                                              - \\
const __known_weak_secrets: ReadonlySet<string> = new Set([
  'dev-secret-change-me',
  'dev-secret',
  'changeme',
  'secret',
  'lua-aegis-dev-bootstrap',
  'dev-lua-aegis-session-secret-change-in-production-0000000000000000000000',
  'dev-lua-aegis-encrypt-key-0000000',
  'dev-lua-aegis-hmac-secret-0000000',
  'dev-rewards-hmac-secret-change-me-0000000000000000',
  'dev-hmac-secret',
  'dev-session-secret-change-me-0000',
  'dev-cron-secret-change-me-0000000000000000000000000000000000000000',
  '72e089c9-8b8c-4a1c-9fbb-cc214d0c8b3',
  'dev-refresh-secret-change-me-in-production-0000000000000000',
  'dev-signup-secret-change-me-in-production-0000000000000000',
  'dev-rewards-jwt-secret-change-me-in-production-00000000000',
  '',
])

// - security-critical secret names. ANY read of these via req_secret (not just req_secret_strict)    - \\
// - is held to the strong-secret bar in production, so the ~50 existing req_secret('JWT_SECRET', …)   - \\
// - call sites can't silently run on a weak/short key. dev is unaffected.                             - \\
const __critical_secret_names: ReadonlySet<string> = new Set([
  'JWT_SECRET',
  'JWT_REFRESH_SECRET',
  'SESSION_SECRET',
  'SCRIPT_ENCRYPTION_KEY',
  'SCRIPT_HMAC_SECRET',
  'JWT_REWARDS_SECRET',
  'REWARDS_HMAC_SECRET',
  'SIGNUP_TOKEN_SECRET',
  'BOOTSTRAP_SECRET',
  'CRON_SECRET',
  'INTERNAL_API_KEY',
])

/**
 * @description in production, reject a secret value that is a known-weak dev fallback or shorter than
 *   32 chars. no-op outside production. throws on violation.
 * @param {string} name - env var name (for the error message)
 * @param {string} val - the resolved secret value
 * @returns {void}
 */
function __enforce_strong_secret(name: string, val: string): void {

  if (process.env.NODE_ENV !== 'production') return
  if (__known_weak_secrets.has(val)) {
    throw new Error(`[ - ENV - ] secret ${name} matches a known-weak dev fallback string — set a real value`)
  }
  if (val.length < 32) {
    throw new Error(`[ - ENV - ] secret ${name} is too short (<32 chars) — use 32+ random bytes`)
  }

}

/**
 * @description get a required secret — throws in production if the env var is absent, returns
 *   dev_fallback in non-production only. for security-critical names (see __critical_secret_names)
 *   a value that IS set is additionally held to the strong-secret bar in production.
 * @param {string} name - env var name
 * @param {string} dev_fallback - value used only in development when the var is not set
 * @returns {string}
 */
export function req_secret(name: string, dev_fallback: string): string {

  const val = process.env[name]
  if (val) {
    if (__critical_secret_names.has(name)) __enforce_strong_secret(name, val)
    return val
  }
  if (process.env.NODE_ENV === 'production') {
    throw new Error(`[ - ENV - ] missing required secret: ${name}`)
  }
  return dev_fallback

}

/**
 * @description like req_secret but ALWAYS enforces the strong-secret bar in production (not just for
 *   names in __critical_secret_names). used by endpoints where a missed/weak env var would silently
 *   downgrade a wire-protocol HMAC to a guessable key.
 * @param {string} name - env var name
 * @param {string} dev_fallback - value used only in development
 * @returns {string}
 */
export function req_secret_strict(name: string, dev_fallback: string): string {

  const val = process.env[name]
  if (!val) {
    if (process.env.NODE_ENV === 'production') {
      throw new Error(`[ - ENV - ] missing required secret: ${name} (strict)`)
    }
    return dev_fallback
  }
  __enforce_strong_secret(name, val)
  return val

}

/**
 * @description parse AUTH_NODES (a JSON array of base-URL strings) into the regional node list the
 *   /server/sync endpoint hands to the SDK. invalid / empty → a single-node list of [fallback].
 *   trailing slashes are kept as authored (the SDK normalizes them when building URLs).
 * @param {string} key - env var name (AUTH_NODES)
 * @param {string} fallback - base url used when the var is unset/invalid (the app's own origin)
 * @returns {string[]}
 */
function parse_nodes(key: string, fallback: string): string[] {
  const raw = process.env[key]
  if (!raw) return [fallback]
  try {
    const parsed = JSON.parse(raw)
    if (Array.isArray(parsed)) {
      const urls = parsed.filter((u): u is string => typeof u === 'string' && /^https?:\/\//.test(u))
      if (urls.length > 0) return urls
    }
  } catch {
    // - malformed json → fall through to single-node default - \\
  }
  return [fallback]
}

/**
 * @description parse a JSON array of https URLs from env, returning [] when unset/malformed.
 *   like parse_nodes but with an empty-list default (no fallback URL) — used for opt-in lists
 *   such as the drained-node set.
 * @param {string} key - env var name
 * @returns {string[]}
 */
function parse_nodes_optional(key: string): string[] {

  const raw = process.env[key]
  if (!raw) return []
  try {
    const parsed = JSON.parse(raw)
    if (Array.isArray(parsed)) {
      return parsed.filter((u): u is string => typeof u === 'string' && /^https?:\/\//.test(u))
    }
  } catch {
    // - malformed json → empty list - \\
  }
  return []

}

/**
 * @description parse a comma-separated list of origin URLs from env. used for CORS_ALLOWED_ORIGINS
 *   on the api subdomain (multiple frontends can be allowlisted). returns [fallback] when unset.
 * @param {string} key - env var name
 * @param {string} fallback - single origin to use when env is unset/invalid
 * @returns {string[]}
 */
function parse_origins(key: string, fallback: string): string[] {
  const raw = (process.env[key] ?? '').trim()
  if (!raw) return [fallback]
  const __origins = raw
    .split(',')
    .map(s => s.trim())
    .filter(s => /^https?:\/\/[^\s]+$/.test(s))
  return __origins.length > 0 ? __origins : [fallback]
}

// !!! SESSION_SECRET CANONICAL FALLBACK !!! \\
// - one dev fallback for SESSION_SECRET across the whole codebase. previously 3 different fallback - \\
// - strings were hardcoded across 13 files — in dev with no SESSION_SECRET set, HWID + IP hashes    - \\
// - computed in different controllers would diverge → spurious "HWID mismatch" 401s.                 - \\
// - this string is in __known_weak_secrets so production refuses to boot if anyone copies a dev      - \\
// - .env into prod (the long form is the safest of the historic fallbacks).                          - \\
const __SESSION_SECRET_DEV_FALLBACK = 'dev-lua-aegis-session-secret-change-in-production-0000000000000000000000'

/**
 * @description resolve SESSION_SECRET with a canonical dev fallback. callers MUST use this helper
 *   instead of calling `req_secret('SESSION_SECRET', '...some literal...')` directly — otherwise
 *   different modules end up hashing with different "secrets" in dev.
 * @returns {string}
 */
export function session_secret(): string {
  return req_secret('SESSION_SECRET', __SESSION_SECRET_DEV_FALLBACK)
}

export const env = {
  // - supabase - \\
  supabase_url          : require_env('NEXT_PUBLIC_SUPABASE_URL'),
  supabase_service_key  : require_env('SUPABASE_SERVICE_ROLE_KEY'),
  supabase_anon_key     : require_env('SUPABASE_ANON_KEY'),

  // - jwt - \\
  jwt_secret            : require_env('JWT_SECRET'),
  jwt_refresh_secret    : require_env('JWT_REFRESH_SECRET'),
  jwt_expires_in        : optional_env('JWT_EXPIRES_IN',         '15m'),
  jwt_refresh_expires_in: optional_env('JWT_REFRESH_EXPIRES_IN', '7d'),

  // - internal - \\
  internal_api_key      : require_env('INTERNAL_API_KEY'),

  // - shared secret between lua-aegis (verifier) and lua-aegis-user-bot (sender). bot sends     - \\
  // - `X-Aegis-Bot-Secret: <this>` on every API call; only with a matching header does the      - \\
  // - server accept a 32-hex login_key as Bearer. without it, login_key Bearer is rejected with - \\
  // - LOGIN_KEY_AS_BEARER. allows the bot to keep using the user-supplied login_key as Bearer    - \\
  // - while external scripts must use a 64-hex developer_api_tokens token from /settings/api_tokens. - \\
  bot_api_shared_secret : req_secret_strict('BOT_API_SHARED_SECRET', 'dev-bot-shared-secret-change-me-in-production-0000'),

  // - crypto - \\
  encryption_key        : require_env('SCRIPT_ENCRYPTION_KEY'),
  hmac_secret           : require_env('SCRIPT_HMAC_SECRET'),

  // - redis - \\
  redis_url             : optional_env('REDIS_URL', 'redis://localhost:6379'),

  // - cloudflare r2 (s3-compatible). all OPTIONAL — req_secret previously made the entire app refuse - \\
  // - to boot when R2 wasn't configured, even for deploys that don't upload anything (e.g. dashboard- - \\
  // - only stacks). credentials default to empty string; core/storage/r2.ts lazy-throws on the FIRST   - \\
  // - actual storage op if any required field is empty, so misconfiguration still surfaces clearly,    - \\
  // - but only when a write/read is attempted.                                                          - \\
  s3_bucket             : optional_env('R2_BUCKET',             'lua-aegis-scripts'),
  s3_region             : optional_env('R2_REGION',             'auto'),
  s3_access_key_id      : optional_env('R2_ACCESS_KEY_ID',      ''),
  s3_secret_access_key  : optional_env('R2_SECRET_ACCESS_KEY',  ''),
  s3_endpoint           : optional_env('R2_ENDPOINT',           ''),
  // - cdn for user-facing assets (avatars). r2_public_url = the custom-domain origin               - \\
  // - (e.g. https://cdn.luaegis.net); r2_public_bucket = a SEPARATE public R2 bucket that domain    - \\
  // - fronts. kept apart from s3_bucket so the private scripts bucket is NEVER exposed. both empty   - \\
  // - in dev → avatar ops fall back to the private bucket + the app /avatars/[id] proxy (relative    - \\
  // - urls), so local work needs no public bucket. set BOTH together in prod.                         - \\
  r2_public_url         : optional_env('R2_PUBLIC_URL',         ''),
  r2_public_bucket      : optional_env('R2_PUBLIC_BUCKET',      ''),

  // - rate limiting - \\
  rate_limit_window_ms  : parseInt(optional_env('RATE_LIMIT_WINDOW_MS',   '60000'), 10),
  rate_limit_max        : parseInt(optional_env('RATE_LIMIT_MAX_REQUESTS', '60'),   10),

  // - app + subdomain URLs (prod = different hosts, dev = all collapse to localhost) — prod-required - \\
  // - so we never advertise a private/LAN origin to clients or the loader.                            - \\
  // -   app_url    — dashboard + marketing (luaegis.net)                                                - \\
  // -   api_url    — JSON API only (api.luaegis.net), dashboard JS calls this cross-origin             - \\
  // -   ads_url    — reward landing + reward public API (ads.luaegis.net)                              - \\
  // -   loader_url — loader-script delivery + loader-internal APIs (loader.luaegis.net). new bootstraps - \\
  // -                use this directly; legacy clients hitting luaegis.net/scripts/v4/* get 301'd here.  - \\
  app_url          : require_url_in_prod('NEXT_PUBLIC_APP_URL',    'http://192.168.1.5:3000'),
  api_url          : require_url_in_prod('NEXT_PUBLIC_API_URL',    'http://192.168.1.5:3000'),
  ads_url          : require_url_in_prod('NEXT_PUBLIC_ADS_URL',    'http://192.168.1.5:3000'),
  loader_url       : require_url_in_prod('NEXT_PUBLIC_LOADER_URL', 'http://192.168.1.5:3000'),
  // -   docs_url    — public documentation site (docs.luaegis.net) - \\
  // -   sdk_url     — public SDK surface (sdk.luaegis.net), e.g. /sdk/keycheck called from Roblox - \\
  // -   redirect_url — short-link / vanity redirector (redirect.luaegis.net). serves /discord, etc.   - \\
  // -                  one place to change the destination if an invite rotates.                       - \\
  docs_url         : require_url_in_prod('NEXT_PUBLIC_DOCS_URL',     'http://192.168.1.5:3000'),
  sdk_url          : require_url_in_prod('NEXT_PUBLIC_SDK_URL',      'http://192.168.1.5:3000'),
  // -   redirect_url — optional: subdomain not required to be live before this app boots. falls back  - \\
  // -                 to direct discord invite so footer links still work until redirect.luaegis.net   - \\
  // -                 has DNS + nginx wired up.                                                         - \\
  redirect_url     : optional_env('NEXT_PUBLIC_REDIRECT_URL', 'https://discord.gg/qeMAFDWrn6'),
  // -   static_url  — neutral CDN host for /_s/static/* (Next assetPrefix). EMPTY = assets served    - \\
  // -                 same-origin (current behaviour). set to https://static.luaegis.net once that    - \\
  // -                 host is live so ad/privacy blockers can't nuke the JS/CSS/fonts by the `ads.`    - \\
  // -                 hostname. assetPrefix + NEXT_PUBLIC are BUILD-TIME → REBUILD after changing.     - \\
  static_url       : optional_env('NEXT_PUBLIC_STATIC_URL', ''),
  // -   assets_url  — neutral CDN host for the next/image optimizer (/_cdn/assets?url=...). EMPTY =    - \\
  // -                 images served same-origin /_s/image (current behaviour). set to                   - \\
  // -                 https://assets.luaegis.net once that host is live so ad/privacy blockers can't     - \\
  // -                 nuke images by the `ads.` hostname, and edge-cache them near users. images.path +  - \\
  // -                 NEXT_PUBLIC are BUILD-TIME → REBUILD after changing.                                - \\
  assets_url       : optional_env('NEXT_PUBLIC_ASSETS_URL', ''),
  // - CORS allowlist for api subdomain. comma-separated origins (e.g. https://luaegis.net,https://www.luaegis.net). - \\
  // - falls back to [app_url] when unset.                                                                  - \\
  cors_allowed_origins: parse_origins('CORS_ALLOWED_ORIGINS', require_url_in_prod('NEXT_PUBLIC_APP_URL', 'http://192.168.1.5:3000')),
  // - regional auth nodes the /sync endpoint advertises. SDK picks the geo-nearest, races by latency - \\
  // - when a region has several, and skips any listed in auth_nodes_drained. default = [app_url].     - \\
  auth_nodes       : parse_nodes('AUTH_NODES', require_url_in_prod('NEXT_PUBLIC_APP_URL', 'http://192.168.1.5:3000')),
  // - nodes to drain (full / maintenance). advertised as `nodes_full` so the SDK skips them. unset = none. - \\
  auth_nodes_drained: parse_nodes_optional('AUTH_NODES_DRAINED'),
  is_production    : process.env.NODE_ENV === 'production',

  // - Discord auto-join: invite code (or full discord.gg/<code> url) that NEW Discord sign-ups are     - \\
  // - added to after accepting the Terms. empty = no auto-join. the bot (DISCORD_USER_BOT_TOKEN /       - \\
  // - DISCORD_BOT_TOKEN) MUST be in that guild with the Create Invite permission for Discord to allow it. - \\
  discord_autojoin_invite: optional_env('DISCORD_AUTOJOIN_INVITE', 'Mj8KVzgbg'),

  // - loader hardening flag (opt-in). when true, /pl preload refuses to serve the un-obfuscated     - \\
  // - wrapped fallback if the obfuscated artifact is missing. it's a 0/1 toggle, NOT a secret — read - \\
  // - via optional_env so an unset var defaults to off instead of throwing in production.             - \\
  luraph_required  : optional_env('LURAPH_REQUIRED', '0') === '1',

  // - debug observability DM (owner-only). all OPTIONAL. the transport (core/observability) reads      - \\
  // - process.env directly so it stays testable; these mirror the same vars as a single typed surface. - \\
  // - the bot token is intentionally NOT surfaced here — tokens stay process.env-only (like DISCORD_*). - \\
  debug_dm_enabled            : optional_env('DEBUG_DM_ENABLED', '1') !== '0',
  debug_dm_discord_id         : optional_env('DEBUG_DM_DISCORD_ID', '1118453649727823974'),
  debug_dm_fallback_channel_id: optional_env('DEBUG_DM_FALLBACK_CHANNEL_ID', ''),
  debug_dm_dedup_s            : parseInt(optional_env('DEBUG_DM_DEDUP_S',         '600'),  10),
  debug_dm_min_interval_ms    : parseInt(optional_env('DEBUG_DM_MIN_INTERVAL_MS', '1500'), 10),

  // - transactional email (Resend) for verify + password-reset links. OPTIONAL: when RESEND_API_KEY is - \\
  // - unset the resend.ts helper logs + returns false so callers degrade instead of throwing (dev work  - \\
  // - + the forgot-password path stay response-neutral). EMAIL_FROM must be a Resend-verified sender on  - \\
  // - luaegis.net once SPF/DKIM DNS is wired in Cloudflare.                                               - \\
  resend_api_key   : optional_env('RESEND_API_KEY', ''),
  email_from       : optional_env('EMAIL_FROM', 'LuaAegis <noreply@luaegis.net>'),
} as const
