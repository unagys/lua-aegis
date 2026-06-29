// - shared avatar resolution. collapses an account's three avatar sources into ONE renderable url:    - \\
// -   1. custom_avatar_url — a user-uploaded avatar (relative app path `/avatars/{id}?v={ts}`)          - \\
// -   2. the Discord CDN avatar (built from discord_id + the bare hash) when a Discord is linked         - \\
// -   3. a deterministic default picked per-account from public/assets/avatar/template/{1..N}.png        - \\
// - never returns null: an account with no Discord + no upload still gets a stable default, so every    - \\
// - render site can drop its own letter-fallback branch and just render <img src={resolve_avatar_url}>. - \\

import { discord_avatar_url } from '@/lib/discord_avatar'
import { env }                from '@/lib/env'

// - number of default template images shipped under public/assets/avatar/template/{1..N}.png. bump     - \\
// - this when adding more templates so the deterministic picker spreads accounts across all of them.    - \\
export const __avatar_template_count = 5

/**
 * @description stable 32-bit hash of a string (deterministic across server + client) so an account
 *   always lands on the same default template. NOT cryptographic — only used for even distribution.
 * @param {string} value
 * @returns {number} non-negative 32-bit integer
 */
function __stable_hash(value: string): number {

  let h = 0
  for (let i = 0; i < value.length; i++) {
    h = (Math.imul(h, 31) + value.charCodeAt(i)) | 0
  }
  return h >>> 0

}

/**
 * @description deterministic default-avatar path for an account — picks one of the shipped template
 *   images by hashing the account id, so the choice is stable per account and spread across the set.
 * @param {string} account_id - account UUID
 * @returns {string} root-relative asset path
 */
export function default_avatar_url(account_id: string): string {

  const __n    = (__stable_hash(account_id) % __avatar_template_count) + 1
  const __path = `/assets/avatar/template/${__n}.png`
  // - absolute cdn url when the public bucket + custom domain are configured (prod), else relative   - \\
  // - so dev serves the templates straight from the app's /public.                                    - \\
  return env.r2_public_url ? `${env.r2_public_url}${__path}` : __path

}

export interface avatar_sources {
  account_id       : string
  // - bare Discord hash (accounts.avatar) or null. - \\
  avatar           : string | null
  discord_id       : string | null
  // - uploaded custom avatar (relative app path) or null. - \\
  custom_avatar_url: string | null
}

/**
 * @description collapse an account's avatar sources into a single renderable url. priority: uploaded
 *   custom avatar → Discord CDN avatar → deterministic default template. always returns a string.
 * @param {avatar_sources} src
 * @returns {string}
 */
export function resolve_avatar_url(src: avatar_sources): string {

  if (src.custom_avatar_url)         return src.custom_avatar_url
  if (src.discord_id && src.avatar)  return discord_avatar_url(src.discord_id, src.avatar)
  return default_avatar_url(src.account_id)

}
