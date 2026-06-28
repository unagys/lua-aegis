// - shared Discord avatar URL builder. used by:                                                   - \\
// -   · the reward landing client to render the signed-in visitor's avatar                          - \\
// -   · the OAuth callback at save-time so the visitor cookie JWT stores a full CDN URL              - \\
// -   · the users dashboard page as a defensive expansion for legacy rows that have bare hashes       - \\
// -                                                                                                    - \\
// - Discord's /users/@me endpoint returns `avatar` as just the hash (e.g. "746c7e4f...") — NOT a       - \\
// - full URL. dereferencing the bare hash as `<img src>` yields a same-origin GET that 404s. always    - \\
// - run the hash through this helper before persisting or rendering.                                    - \\

/**
 * @description build the full Discord CDN URL for a user's avatar. when the hash is null (user
 *   never uploaded a custom avatar), falls back to the default-avatar embed using the
 *   (id >> 22) % 6 selector — that's the post-discriminator default-avatar algorithm.
 * @param {string}          id    Discord user ID (snowflake string)
 * @param {string | null}   hash  bare avatar hash from /users/@me, or null
 * @returns {string} https://cdn.discordapp.com/... PNG URL
 */
export function discord_avatar_url(id: string, hash: string | null): string {

  if (!hash) {
    // - default avatar — post-discriminator users use (id >> 22) % 6 to pick one of 6 colors. - \\
    const idx = (BigInt(id) >> 22n) % 6n
    return `https://cdn.discordapp.com/embed/avatars/${idx}.png`
  }
  return `https://cdn.discordapp.com/avatars/${id}/${hash}.png?size=64`

}

/**
 * @description build the full Discord CDN URL for a guild's icon. animated icons are prefixed `a_`
 *   and served as gif; others as png. returns null when the guild has no custom icon so the caller
 *   can render a monogram fallback. single source of truth for the icon URL shape (the bots list,
 *   the guild-resolve controller, and the reward bootstrap all call this).
 * @param {string}        id    guild ID (snowflake string)
 * @param {string | null} hash  bare icon hash from GET /guilds/{id}, or null
 * @param {number}        size  square px (default 128)
 * @returns {string | null}
 */
export function discord_guild_icon_url(id: string, hash: string | null, size: number = 128): string | null {

  if (!hash) return null
  return `https://cdn.discordapp.com/icons/${id}/${hash}.${hash.startsWith('a_') ? 'gif' : 'png'}?size=${size}`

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
