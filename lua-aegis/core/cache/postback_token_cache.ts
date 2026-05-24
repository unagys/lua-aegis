import { make_endpoint_cache } from '@core/cache/_simple_endpoint_cache'

// - cache the accounts.id lookup keyed by postback_token. every Lootlabs S2S postback hits          - \\
// - /ads/postback/<postback_token>?... and currently runs an indexed SELECT on accounts. owner       - \\
// - pastes the token into Lootlabs once and rarely rotates, so this is a textbook read-heavy /       - \\
// - write-rare candidate. 5-min TTL caps invalidation lag (owner can rotate via UI; we explicit-    - \\
// - invalidate on rotate). value shape: { owner_id: string } JSON (~50 bytes).                       - \\
// -                                                                                                   - \\
// - falls through transparently on Redis miss / Redis-down — the postback handler still reads PG.    - \\

const __cache = make_endpoint_cache('acct:postback', 300)

interface __cached {
  owner_id: string
}

/**
 * @description look up the cached owner_id for a postback_token.
 * @param {string} postback_token
 * @returns {Promise<string | null>} owner_id, or null on cache miss / null entry
 */
export async function postback_token_owner_get(postback_token: string): Promise<string | null> {

  const raw = await __cache.get(postback_token)
  if (!raw) return null
  const __r = raw as Partial<__cached>
  return typeof __r.owner_id === 'string' ? __r.owner_id : null

}

/**
 * @description seed the cache after a successful PG lookup. value is the resolved owner_id.
 * @param {string} postback_token
 * @param {string} owner_id
 * @returns {Promise<void>}
 */
export async function postback_token_owner_seed(postback_token: string, owner_id: string): Promise<void> {

  await __cache.seed(postback_token, { owner_id } satisfies __cached)

}

/**
 * @description explicit invalidation. call when an account's postback_token is rotated so the
 *   old token's cache entry doesn't keep accepting postbacks for the old owner mapping.
 * @param {string} postback_token  - the OLD token being invalidated (post-rotate, the new token
 *                                    will be cached fresh on its first postback hit).
 * @returns {Promise<void>}
 */
export async function postback_token_owner_invalidate(postback_token: string): Promise<void> {

  await __cache.invalidate(postback_token)

}
