// - shared Discord avatar/banner/icon URL builder. used by:                                          - \\
// -   · the reward landing client to render the signed-in visitor's avatar                          - \\
// -   · the OAuth callback at save-time so the visitor cookie JWT stores a full CDN URL              - \\
// -   · the users dashboard page as a defensive expansion for legacy rows that have bare hashes       - \\
// -   · the Discord user/guild controllers so every avatar/icon/banner shape is built in one place   - \\
// -                                                                                                    - \\
// - Discord's /users/@me endpoint returns `avatar` as just the hash (e.g. "746c7e4f...") — NOT a       - \\
// - full URL. dereferencing the bare hash as `<img src>` yields a same-origin GET that 404s. always    - \\
// - run the hash through this helper before persisting or rendering.                                    - \\
// -                                                                                                    - \\
// - every URL is routed through the app's own image-optimizer host (assets.luaegis.net/_s/image)     - \\
// - instead of pointing straight at cdn.discordapp.com, so the browser never talks to Discord's CDN   - \\
// - directly — same CDN-alias pattern already used for static assets and fonts (next.config.ts).      - \\

const __default_assets_url = 'https://assets.luaegis.net'

/**
 * @description proxy an absolute image URL through the app's own next/image optimizer host
 *   (assets.luaegis.net/_s/image) instead of exposing the origin host (e.g. cdn.discordapp.com)
 *   to the browser. `remotePatterns` in next.config.ts already allowlists the Discord CDN hosts,
 *   so the optimizer fetches server-side and re-serves the bytes from our own CDN alias.
 * @param {string} url  absolute source image URL (e.g. a cdn.discordapp.com URL)
 * @param {number} size requested width in px — must match a size in next.config.ts's images.imageSizes
 * @returns {string} absolute assets.luaegis.net/_s/image URL
 */
function __proxy_via_assets_cdn(url: string, size: number): string {

  const __raw    = (process.env.NEXT_PUBLIC_ASSETS_URL ?? __default_assets_url).trim()
  const __prefix = (__raw || __default_assets_url).replace(/\/+$/, '')
  return `${__prefix}/_s/image?url=${encodeURIComponent(url)}&w=${size}&q=75`

}

/**
 * @description build the full Discord CDN URL for a user's avatar, proxied through the app's own
 *   asset CDN host. when the hash is null (user never uploaded a custom avatar), falls back to the
 *   default-avatar embed using the (id >> 22) % 6 selector — that's the post-discriminator
 *   default-avatar algorithm. animated hashes (`a_` prefix) are served as gif, others as png.
 * @param {string}          id    Discord user ID (snowflake string)
 * @param {string | null}   hash  bare avatar hash from /users/@me, or null
 * @param {number}          size  square px (default 64)
 * @returns {string} assets.luaegis.net/_s/image proxy URL
 */
export function discord_avatar_url(id: string, hash: string | null, size: number = 64): string {

  if (!hash) {
    // - default avatar — post-discriminator users use (id >> 22) % 6 to pick one of 6 colors. - \\
    const idx = (BigInt(id) >> 22n) % 6n
    return __proxy_via_assets_cdn(`https://cdn.discordapp.com/embed/avatars/${idx}.png`, size)
  }
  const ext = hash.startsWith('a_') ? 'gif' : 'png'
  return __proxy_via_assets_cdn(`https://cdn.discordapp.com/avatars/${id}/${hash}.${ext}?size=${size}`, size)

}

/**
 * @description build the full Discord CDN URL for a user's profile banner, proxied through the app's
 *   own asset CDN host. returns null when the user has no banner set.
 * @param {string}        id    Discord user ID (snowflake string)
 * @param {string | null} hash  bare banner hash from /users/@me, or null
 * @param {number}        size  banner width px (default 1024)
 * @returns {string | null}
 */
export function discord_user_banner_url(id: string, hash: string | null, size: number = 1024): string | null {

  if (!hash) return null
  const ext = hash.startsWith('a_') ? 'gif' : 'png'
  return __proxy_via_assets_cdn(`https://cdn.discordapp.com/banners/${id}/${hash}.${ext}?size=${size}`, size)

}

/**
 * @description build the full Discord CDN URL for a guild's icon, proxied through the app's own
 *   asset CDN host. animated icons are prefixed `a_` and served as gif; others as png. returns null
 *   when the guild has no custom icon so the caller can render a monogram fallback. single source of
 *   truth for the icon URL shape (the bots list, the guild-resolve controller, and the reward
 *   bootstrap all call this).
 * @param {string}        id    guild ID (snowflake string)
 * @param {string | null} hash  bare icon hash from GET /guilds/{id}, or null
 * @param {number}        size  square px (default 128)
 * @returns {string | null}
 */
export function discord_guild_icon_url(id: string, hash: string | null, size: number = 128): string | null {

  if (!hash) return null
  const ext = hash.startsWith('a_') ? 'gif' : 'png'
  return __proxy_via_assets_cdn(`https://cdn.discordapp.com/icons/${id}/${hash}.${ext}?size=${size}`, size)

}

/**
 * @description build the full Discord CDN URL for a bot's per-guild member avatar override, proxied
 *   through the app's own asset CDN host. returns null when no per-guild override is set.
 * @param {string}        guild_id guild ID (snowflake string)
 * @param {string}        user_id  Discord user ID (snowflake string)
 * @param {string | null} hash     bare per-guild avatar hash from GET /guilds/{id}/members/{id}, or null
 * @param {number}        size     square px (default 128)
 * @returns {string | null}
 */
export function discord_guild_member_avatar_url(
  guild_id: string,
  user_id : string,
  hash    : string | null,
  size    : number = 128,
): string | null {

  if (!hash) return null
  const ext = hash.startsWith('a_') ? 'gif' : 'png'
  return __proxy_via_assets_cdn(`https://cdn.discordapp.com/guilds/${guild_id}/users/${user_id}/avatars/${hash}.${ext}?size=${size}`, size)

}

/**
 * @description build the full Discord CDN URL for a bot's per-guild member banner override, proxied
 *   through the app's own asset CDN host. returns null when no per-guild override is set.
 * @param {string}        guild_id guild ID (snowflake string)
 * @param {string}        user_id  Discord user ID (snowflake string)
 * @param {string | null} hash     bare per-guild banner hash from GET /guilds/{id}/members/{id}, or null
 * @param {number}        size     banner width px (default 600)
 * @returns {string | null}
 */
export function discord_guild_member_banner_url(
  guild_id: string,
  user_id : string,
  hash    : string | null,
  size    : number = 600,
): string | null {

  if (!hash) return null
  const ext = hash.startsWith('a_') ? 'gif' : 'png'
  return __proxy_via_assets_cdn(`https://cdn.discordapp.com/guilds/${guild_id}/users/${user_id}/banners/${hash}.${ext}?size=${size}`, size)

}

/**
 * @description normalise a stored-avatar value that MIGHT be either a bare hash (legacy) or
 *   already a full URL (post-fix). returns null only when both id and value are missing — the
 *   caller can then decide to render a placeholder. idempotent: full URLs pass through unchanged.
 * @param {string | null | undefined} id     Discord user ID (snowflake) — needed to expand hashes
 * @param {string | null | undefined} value  either a bare hash, a full URL, or empty
 * @returns {string | null}
 */
export function normalise_discord_avatar(
  id   : string | null | undefined,
  value: string | null | undefined,
): string | null {

  if (!value)                  return null
  if (value.startsWith('http')) return value
  // - already a root-relative asset path (e.g. marketing preview pfp) → use as-is. - \\
  if (value.startsWith('/'))    return value
  if (!id)                     return null
  return discord_avatar_url(id, value)

}
