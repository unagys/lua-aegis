import { get_redis }              from '@core/cache/redis'
import { __OPERATOR_DISCORD_ID }  from '@/lib/constants'

// - loader testing-mode config — operator-controlled switch that decides WHICH sessions emit verbose  - \\
// - loader logs to the operator "Loader" tab console. stored in Redis (hot-path: read at /init) so it  - \\
// - toggles instantly without a deploy. null-safe: when Redis is absent, testing is treated as OFF.    - \\
// -                                                                                                      - \\
// - scope (combination, per design): a session is "in testing" when `enabled` AND any of:               - \\
// -   - operator_sessions && the session's discord_id === the operator, OR                               - \\
// -   - the session's script_id ∈ script_ids, OR                                                          - \\
// -   - the session's key_id ∈ key_ids.                                                                    - \\

export interface loader_testing_config {
  enabled          : boolean
  operator_sessions: boolean
  script_ids       : string[]
  key_ids          : string[]
}

const __KEY = 'loader:testing:config'

const __DEFAULT: loader_testing_config = {
  enabled          : false,
  operator_sessions: true,
  script_ids       : [],
  key_ids          : [],
}

// - tiny in-memory cache so the hot /init path doesn't hit Redis every call. set_testing_config      - \\
// - refreshes it immediately, so an operator toggle is visible within the TTL at worst.               - \\
let   __cfg_cache: { value: loader_testing_config; at: number } | null = null
const __CFG_TTL_MS = 3_000

function __coerce(raw: unknown): loader_testing_config {

  const __o = (raw ?? {}) as Partial<loader_testing_config>
  return {
    enabled          : __o.enabled === true,
    operator_sessions: __o.operator_sessions !== false,
    script_ids       : Array.isArray(__o.script_ids) ? __o.script_ids.filter(s => typeof s === 'string') : [],
    key_ids          : Array.isArray(__o.key_ids)    ? __o.key_ids.filter(s => typeof s === 'string')    : [],
  }

}

/**
 * @description read the current testing config. returns the all-off-ish default when Redis is absent or
 *   the key is unset/corrupt.
 * @returns {Promise<loader_testing_config>}
 */
export async function get_testing_config(): Promise<loader_testing_config> {

  const __now = Date.now()
  if (__cfg_cache && __now - __cfg_cache.at < __CFG_TTL_MS) return __cfg_cache.value

  const __redis = get_redis()
  if (!__redis) return { ...__DEFAULT }

  try {
    const __raw = await __redis.get(__KEY)
    const __cfg = __raw ? __coerce(JSON.parse(__raw)) : { ...__DEFAULT }
    __cfg_cache = { value: __cfg, at: __now }
    return __cfg
  } catch {
    return { ...__DEFAULT }
  }

}

/**
 * @description merge a partial patch into the testing config and persist it. returns the new config.
 *   no-op fallback (returns the merged value without persisting) when Redis is absent.
 * @param {Partial<loader_testing_config>} patch
 * @returns {Promise<loader_testing_config>}
 */
export async function set_testing_config(patch: Partial<loader_testing_config>): Promise<loader_testing_config> {

  const __cur  = await get_testing_config()
  const __next = __coerce({ ...__cur, ...patch })

  const __redis = get_redis()
  if (__redis) {
    try { await __redis.set(__KEY, JSON.stringify(__next)) } catch { /* non-fatal */ }
  }
  __cfg_cache = { value: __next, at: Date.now() }
  return __next

}

/**
 * @description decide whether a session is in testing scope, given its identifiers. pure — caller
 *   passes the resolved discord_id / script_id / key_id and whether the discord_id is the operator.
 * @param {loader_testing_config} cfg
 * @param {{ is_operator?: boolean; script_id?: string | null; key_id?: string | null }} sess
 * @returns {boolean}
 */
export function is_in_testing_scope(
  cfg : loader_testing_config,
  sess: { is_operator?: boolean; script_id?: string | null; key_id?: string | null },
): boolean {

  if (!cfg.enabled) return false
  if (cfg.operator_sessions && sess.is_operator) return true
  if (sess.script_id && cfg.script_ids.includes(sess.script_id)) return true
  if (sess.key_id    && cfg.key_ids.includes(sess.key_id))       return true
  return false

}

/**
 * @description convenience for the /init path: read the (cached) config and decide whether this session
 *   should stream verbose logs. resolves operator status from the discord_id.
 * @param {{ discord_id?: string | null; script_id?: string | null; key_id?: string | null }} sess
 * @returns {Promise<boolean>}
 */
export async function should_emit_testing(
  sess: { discord_id?: string | null; script_id?: string | null; key_id?: string | null },
): Promise<boolean> {

  const cfg = await get_testing_config()
  if (!cfg.enabled) return false
  return is_in_testing_scope(cfg, {
    is_operator: !!sess.discord_id && sess.discord_id === __OPERATOR_DISCORD_ID,
    script_id  : sess.script_id,
    key_id     : sess.key_id,
  })

}
