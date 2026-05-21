import { get_redis } from '@core/cache/redis'
import type {
  reward_row,
  reward_checkpoint_row,
  reward_blacklist_kind,
  reward_provider_credential_row,
} from '@/models/db'

// - Redis-backed cache for the reward visitor flow (round 7).                                    - \\
// -                                                                                                - \\
// - Every reward visitor hits the same set of read-mostly tables — rewards config, checkpoints     - \\
// - chain, blacklist set, provider credentials. cache them in Redis so /bootstrap, /start, /step,   - \\
// - /callback don't re-fetch from Postgres every visitor. ~45% of reward egress comes from these    - \\
// - reads. invalidation is precise: owner mutations DEL the relevant cache key, otherwise TTL        - \\
// - handles eventual consistency.                                                                    - \\
// -                                                                                                   - \\
// - Resilient: when Redis is unavailable, get_redis() returns null → all reads + writes no-op →       - \\
// - callers fall through to PG transparently.                                                          - \\
// -                                                                                                    - \\
// - Keyspace:                                                                                            - \\
// -   rwd:slug:<slug>            → reward_row JSON (human-friendly /ad-reward/<slug> page lookup)         - \\
// -   rwd:tok:<slug_token>       → reward_row JSON (opaque /api/v3/r/<slug_token>/* API lookup)            - \\
// -   rwd:id:<reward_id>         → reward_row JSON  (token / id lookups go via slug after first fetch)    - \\
// -   rwd:cp:<reward_id>         → reward_checkpoint_row[] JSON (full chain, ordered by position)          - \\
// -   rwd:bl:<reward_id>:<kind>  → SET of `value` strings (per-kind blacklist)                              - \\
// -   rwd:cred:<credential_id>   → reward_provider_credential_row JSON                                      - \\

// !!! TTLs !!! \\

const __TTL_REWARD_CONFIG    = 5  * 60   // - 5 min — owner config rarely changes mid-flight - \\
const __TTL_CHECKPOINTS      = 5  * 60   // - 5 min — owner edits invalidate explicitly       - \\
const __TTL_BLACKLIST_SET    = 60        // - 60 s  — manual moderation, want recent          - \\
const __TTL_CREDENTIALS      = 5  * 60   // - 5 min — token rotation invalidates explicitly  - \\

// !!! REWARD CONFIG (by slug) !!! \\

const __KEY_RWD_SLUG  = (slug : string) => `rwd:slug:${slug}`
const __KEY_RWD_TOKEN = (token: string) => `rwd:tok:${token}`
const __KEY_RWD_ID    = (id   : string) => `rwd:id:${id}`

/**
 * @description try to fetch a cached reward row by slug. returns null on cache miss / Redis down.
 * @param {string} slug
 * @returns {Promise<reward_row | null>}
 */
export async function reward_cache_get_by_slug(slug: string): Promise<reward_row | null> {

  const redis = get_redis()
  if (!redis) return null
  try {
    const raw = await redis.get(__KEY_RWD_SLUG(slug))
    return raw ? (JSON.parse(raw) as reward_row) : null
  } catch { return null }

}

/**
 * @description try to fetch a cached reward row by slug_token (the opaque ID used in API URLs).
 *   parallel to reward_cache_get_by_slug; both keys cache the same row so /b reads stay hot.
 * @param {string} slug_token  32-char hex
 * @returns {Promise<reward_row | null>}
 */
export async function reward_cache_get_by_slug_token(slug_token: string): Promise<reward_row | null> {

  const redis = get_redis()
  if (!redis) return null
  try {
    const raw = await redis.get(__KEY_RWD_TOKEN(slug_token))
    return raw ? (JSON.parse(raw) as reward_row) : null
  } catch { return null }

}

/**
 * @description try to fetch a cached reward row by id.
 * @param {string} id
 * @returns {Promise<reward_row | null>}
 */
export async function reward_cache_get_by_id(id: string): Promise<reward_row | null> {

  const redis = get_redis()
  if (!redis) return null
  try {
    const raw = await redis.get(__KEY_RWD_ID(id))
    return raw ? (JSON.parse(raw) as reward_row) : null
  } catch { return null }

}

/**
 * @description seed both slug+id keys for a reward. called after PG fallback or on owner update.
 * @param {reward_row} row
 * @returns {Promise<void>}
 */
export async function reward_cache_seed(row: reward_row): Promise<void> {

  const redis = get_redis()
  if (!redis) return
  try {
    const json = JSON.stringify(row)
    await Promise.all([
      redis.set(__KEY_RWD_SLUG(row.slug),         json, 'EX', __TTL_REWARD_CONFIG),
      redis.set(__KEY_RWD_TOKEN(row.slug_token),  json, 'EX', __TTL_REWARD_CONFIG),
      redis.set(__KEY_RWD_ID(row.id),             json, 'EX', __TTL_REWARD_CONFIG),
    ])
  } catch { /* swallow */ }

}

/**
 * @description invalidate cached reward by id + slug + slug_token. called when owner edits the
 *   reward config. needs BOTH the old slug (in case it was renamed) and the new slug — caller
 *   passes both. slug_tokens are stable per-row so a single token per id is enough; pass the
 *   current token via the third arg.
 * @param {string} reward_id
 * @param {string[]} slugs
 * @param {string[]} slug_tokens  optional; pass empty array if the row's token isn't known
 * @returns {Promise<void>}
 */
export async function reward_cache_invalidate(
  reward_id  : string,
  slugs      : string[],
  slug_tokens: string[] = [],
): Promise<void> {

  const redis = get_redis()
  if (!redis) return
  try {
    const keys = [
      __KEY_RWD_ID(reward_id),
      ...slugs.map(__KEY_RWD_SLUG),
      ...slug_tokens.map(__KEY_RWD_TOKEN),
    ]
    await redis.del(...keys)
  } catch { /* swallow */ }

}

// !!! CHECKPOINTS CHAIN !!! \\

const __KEY_CP = (reward_id: string) => `rwd:cp:${reward_id}`

/**
 * @description cached checkpoints chain for a reward, ordered by position.
 * @param {string} reward_id
 * @returns {Promise<reward_checkpoint_row[] | null>}
 */
export async function checkpoints_cache_get(reward_id: string): Promise<reward_checkpoint_row[] | null> {

  const redis = get_redis()
  if (!redis) return null
  try {
    const raw = await redis.get(__KEY_CP(reward_id))
    return raw ? (JSON.parse(raw) as reward_checkpoint_row[]) : null
  } catch { return null }

}

/**
 * @description seed the checkpoints chain cache. called after PG fallback or owner mutation.
 * @param {string} reward_id
 * @param {reward_checkpoint_row[]} rows
 * @returns {Promise<void>}
 */
export async function checkpoints_cache_seed(
  reward_id: string,
  rows     : reward_checkpoint_row[],
): Promise<void> {

  const redis = get_redis()
  if (!redis) return
  try {
    await redis.set(__KEY_CP(reward_id), JSON.stringify(rows), 'EX', __TTL_CHECKPOINTS)
  } catch { /* swallow */ }

}

/**
 * @description invalidate the checkpoints chain cache for a reward. called on any checkpoint
 *   add / update / delete / reorder.
 * @param {string} reward_id
 * @returns {Promise<void>}
 */
export async function checkpoints_cache_invalidate(reward_id: string): Promise<void> {

  const redis = get_redis()
  if (!redis) return
  try { await redis.del(__KEY_CP(reward_id)) } catch { /* swallow */ }

}

// !!! BLACKLIST SET (per reward × kind) !!! \\

const __KEY_BL = (reward_id: string, kind: reward_blacklist_kind) => `rwd:bl:${reward_id}:${kind}`

/**
 * @description membership check against the cached blacklist set. returns:
 *   - true  → value is in the set (blocked)
 *   - false → value is NOT in the set
 *   - null  → cache miss / Redis down (caller falls back to PG)
 * @param {string} reward_id
 * @param {reward_blacklist_kind} kind
 * @param {string} value
 * @returns {Promise<boolean | null>}
 */
export async function blacklist_cache_check(
  reward_id: string,
  kind     : reward_blacklist_kind,
  value    : string,
): Promise<boolean | null> {

  const redis = get_redis()
  if (!redis) return null
  try {
    // - check if the set exists (TTL still alive) before trusting absence as "not blacklisted". - \\
    // - SISMEMBER on non-existent key returns 0 → would falsely report "not blacklisted".         - \\
    const exists = await redis.exists(__KEY_BL(reward_id, kind))
    if (exists === 0) return null
    const member = await redis.sismember(__KEY_BL(reward_id, kind), value)
    return member === 1
  } catch { return null }

}

/**
 * @description seed the blacklist set for a (reward, kind). pass empty rows[] explicitly to
 *   cache an empty set (avoids null-vs-empty ambiguity on subsequent checks).
 * @param {string} reward_id
 * @param {reward_blacklist_kind} kind
 * @param {string[]} values
 * @returns {Promise<void>}
 */
export async function blacklist_cache_seed(
  reward_id: string,
  kind     : reward_blacklist_kind,
  values   : string[],
): Promise<void> {

  const redis = get_redis()
  if (!redis) return
  try {
    const key = __KEY_BL(reward_id, kind)
    const pipeline = redis.multi().del(key)
    if (values.length > 0) pipeline.sadd(key, ...values)
    // - even an empty set needs the key to exist so SISMEMBER returns 0 reliably. use a sentinel - \\
    // - then SREM it; or use SADD with an empty value? simpler: SADD a dummy non-matchable value  - \\
    // - and then SREM. cleanest pattern: SADD <key> ''; SREM <key> ''. but PG values are all       - \\
    // - non-empty so we can SADD '__EMPTY__' as a sentinel that real values will never collide.    - \\
    else pipeline.sadd(key, '__EMPTY__')
    pipeline.expire(key, __TTL_BLACKLIST_SET)
    await pipeline.exec()
  } catch { /* swallow */ }

}

/**
 * @description invalidate blacklist cache for a (reward, kind). called on blacklist add/remove.
 * @param {string} reward_id
 * @param {reward_blacklist_kind} kind
 * @returns {Promise<void>}
 */
export async function blacklist_cache_invalidate(
  reward_id: string,
  kind     : reward_blacklist_kind,
): Promise<void> {

  const redis = get_redis()
  if (!redis) return
  try { await redis.del(__KEY_BL(reward_id, kind)) } catch { /* swallow */ }

}

// !!! PROVIDER CREDENTIALS !!! \\

const __KEY_CRED = (credential_id: string) => `rwd:cred:${credential_id}`

/**
 * @description cached provider credential by id.
 * @param {string} credential_id
 * @returns {Promise<reward_provider_credential_row | null>}
 */
export async function credential_cache_get(credential_id: string): Promise<reward_provider_credential_row | null> {

  const redis = get_redis()
  if (!redis) return null
  try {
    const raw = await redis.get(__KEY_CRED(credential_id))
    return raw ? (JSON.parse(raw) as reward_provider_credential_row) : null
  } catch { return null }

}

/**
 * @description seed credential cache.
 * @param {reward_provider_credential_row} row
 * @returns {Promise<void>}
 */
export async function credential_cache_seed(row: reward_provider_credential_row): Promise<void> {

  const redis = get_redis()
  if (!redis) return
  try {
    await redis.set(__KEY_CRED(row.id), JSON.stringify(row), 'EX', __TTL_CREDENTIALS)
  } catch { /* swallow */ }

}

/**
 * @description invalidate credential cache. called on credential token rotation / delete.
 * @param {string} credential_id
 * @returns {Promise<void>}
 */
export async function credential_cache_invalidate(credential_id: string): Promise<void> {

  const redis = get_redis()
  if (!redis) return
  try { await redis.del(__KEY_CRED(credential_id)) } catch { /* swallow */ }

}

// !!! ACTIVE USERS FOR REWARD (cap counter) !!! \\
// - cache hit serves BOTH the extend-resolve path AND the max_keys cap check at /start. invalidate - \\
// - at /finish when a new key is issued (or an existing one is extended). 60s TTL bounds drift if   - \\
// - a key naturally expires while cached.                                                            - \\

const __KEY_ACTIVE_DISCORD = (reward_id: string, discord_id: string) => `rwd:active:d:${reward_id}:${discord_id}`
const __KEY_ACTIVE_VISITOR = (reward_id: string, visitor_id: string) => `rwd:active:v:${reward_id}:${visitor_id}`
const __TTL_ACTIVE_S       = 60

/**
 * @description build the keyspace key for a (reward_id, identity) pair. discord_id wins when both
 *   are present (matches users_active_for_reward DAL priority).
 * @param {string} reward_id
 * @param {{ discord_id?: string | null; visitor_id?: string | null }} ident
 * @returns {string | null} null when no identity present (no cache key possible)
 */
function __key_active(
  reward_id: string,
  ident    : { discord_id?: string | null; visitor_id?: string | null },
): string | null {
  if (ident.discord_id) return __KEY_ACTIVE_DISCORD(reward_id, ident.discord_id)
  if (ident.visitor_id) return __KEY_ACTIVE_VISITOR(reward_id, ident.visitor_id)
  return null
}

/**
 * @description try to fetch the cached active-users array for a (reward, identity). returns null
 *   on cache miss / Redis down — caller falls back to PG.
 * @param {string} reward_id
 * @param {{ discord_id?: string | null; visitor_id?: string | null }} ident
 * @returns {Promise<unknown[] | null>}  user_row[] when cached; null on miss
 */
export async function users_active_cache_get(
  reward_id: string,
  ident    : { discord_id?: string | null; visitor_id?: string | null },
): Promise<unknown[] | null> {

  const redis = get_redis()
  if (!redis) return null
  const key = __key_active(reward_id, ident)
  if (!key) return null
  try {
    const raw = await redis.get(key)
    return raw ? (JSON.parse(raw) as unknown[]) : null
  } catch { return null }

}

/**
 * @description seed the active-users array cache. caller passes the PG-resolved array as `rows`.
 *   stores empty array explicitly (avoids null-vs-empty ambiguity).
 * @param {string} reward_id
 * @param {{ discord_id?: string | null; visitor_id?: string | null }} ident
 * @param {unknown[]} rows
 * @returns {Promise<void>}
 */
export async function users_active_cache_seed(
  reward_id: string,
  ident    : { discord_id?: string | null; visitor_id?: string | null },
  rows     : unknown[],
): Promise<void> {

  const redis = get_redis()
  if (!redis) return
  const key = __key_active(reward_id, ident)
  if (!key) return
  try {
    await redis.set(key, JSON.stringify(rows), 'EX', __TTL_ACTIVE_S)
  } catch { /* swallow */ }

}

/**
 * @description invalidate the active-users cache for a (reward, identity). called at /finish when
 *   a new key row is inserted or an existing one extended — both mutate the active set.
 *   When BOTH identities are provided (anon flow where the user also has a Discord cookie, or any
 *   future hybrid), deletes BOTH the discord-keyed AND visitor-keyed entries — both cache views
 *   are stale after the same write, so clear them both. read-side `__key_active` still uses the
 *   priority order (discord > visitor); only invalidation goes wider on purpose.
 * @param {string} reward_id
 * @param {{ discord_id?: string | null; visitor_id?: string | null }} ident
 * @returns {Promise<void>}
 */
export async function users_active_cache_invalidate(
  reward_id: string,
  ident    : { discord_id?: string | null; visitor_id?: string | null },
): Promise<void> {

  const redis = get_redis()
  if (!redis) return
  const keys: string[] = []
  if (ident.discord_id) keys.push(__KEY_ACTIVE_DISCORD(reward_id, ident.discord_id))
  if (ident.visitor_id) keys.push(__KEY_ACTIVE_VISITOR(reward_id, ident.visitor_id))
  if (keys.length === 0) return
  try { await redis.del(...keys) } catch { /* swallow */ }

}
