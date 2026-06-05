import { get_redis }              from '@core/cache/redis'
import { __OPERATOR_DISCORD_ID }  from '@/lib/constants'

// - development-mode config — operator-controlled. decides whether the dev loader is live, the custom    - \\
// - Luraph options it's built with, and the AND-allowlist (script + key + roblox-id) a dev session must   - \\
// - satisfy. stored in Redis (hot-path: read at dev-loader serve + at /init) so it toggles instantly      - \\
// - without a deploy. null-safe: when Redis is absent, dev mode is treated as OFF.                        - \\
// -                                                                                                        - \\
// - allowlist semantics (AND-gate, per design 2026-06-05):                                                 - \\
// -   allowed only when `enabled` AND discord === operator AND script_uuid ∈ script_ids AND                - \\
// -   key_id ∈ key_ids AND (roblox_ids empty OR roblox_id ∈ roblox_ids).                                  - \\
// -   script_ids / key_ids empty ⇒ refuse (must pick what's under test). roblox_ids empty ⇒ allow any     - \\
// -   (roblox-id is a soft-filter — client-supplied UserId, NOT the security boundary; the token is).      - \\

export type luraph_option_value = string | boolean

export interface loader_dev_config {
  enabled       : boolean
  dev_version   : number | null   // - the pending build version currently STAGED as the un-released dev loader - \\
  roblox_ids    : string[]
  script_ids    : string[]
  key_ids       : string[]
  luraph_options: Record<string, luraph_option_value>
}

const __KEY = 'loader:dev:config'

const __DEFAULT: loader_dev_config = {
  enabled       : false,
  dev_version   : null,
  roblox_ids    : [],
  script_ids    : [],
  key_ids       : [],
  luraph_options: {},
}

// - tiny in-memory cache so the hot serve/init paths don't hit Redis every call. set_dev_config       - \\
// - refreshes it immediately, so an operator toggle is visible within the TTL at worst.                - \\
let   __cfg_cache: { value: loader_dev_config; at: number } | null = null
const __CFG_TTL_MS = 3_000

function __coerce(raw: unknown): loader_dev_config {

  const __o    = (raw ?? {}) as Partial<loader_dev_config>
  const __opts: Record<string, luraph_option_value> = {}
  if (__o.luraph_options && typeof __o.luraph_options === 'object') {
    for (const [k, v] of Object.entries(__o.luraph_options)) {
      if (typeof v === 'string' || typeof v === 'boolean') __opts[k] = v
    }
  }
  return {
    enabled       : __o.enabled === true,
    dev_version   : typeof __o.dev_version === 'number' ? __o.dev_version : null,
    roblox_ids    : Array.isArray(__o.roblox_ids) ? __o.roblox_ids.filter(s => typeof s === 'string') : [],
    script_ids    : Array.isArray(__o.script_ids) ? __o.script_ids.filter(s => typeof s === 'string') : [],
    key_ids       : Array.isArray(__o.key_ids)    ? __o.key_ids.filter(s => typeof s === 'string')    : [],
    luraph_options: __opts,
  }

}

/**
 * @description read the current dev config. returns the all-off default when Redis is absent or the key
 *   is unset/corrupt.
 * @returns {Promise<loader_dev_config>}
 */
export async function get_dev_config(): Promise<loader_dev_config> {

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
 * @description merge a partial patch into the dev config and persist it. only keys present in the patch
 *   are overridden — absent keys keep their stored value. returns the new config.
 * @param {Partial<loader_dev_config>} patch
 * @returns {Promise<loader_dev_config>}
 */
export async function set_dev_config(patch: Partial<loader_dev_config>): Promise<loader_dev_config> {

  const __cur  = await get_dev_config()
  const __next = __coerce({ ...__cur, ...patch })

  const __redis = get_redis()
  if (__redis) {
    try { await __redis.set(__KEY, JSON.stringify(__next)) } catch { /* non-fatal */ }
  }
  __cfg_cache = { value: __next, at: Date.now() }
  return __next

}

/**
 * @description is dev mode globally enabled? cheap cached read for the dev-loader serve gate.
 * @returns {Promise<boolean>}
 */
export async function is_dev_enabled(): Promise<boolean> {

  const cfg = await get_dev_config()
  return cfg.enabled

}

/**
 * @description decide whether a dev session is allowed (AND-gate). pure — caller passes the resolved
 *   discord_id / script_id / key_id / roblox_id. enforces operator-only + the allowlist empty rules.
 * @param {loader_dev_config} cfg
 * @param {{ discord_id?: string | null; script_id?: string | null; key_id?: string | null; roblox_id?: string | null }} sess
 * @returns {boolean}
 */
export function is_dev_session_allowed(
  cfg : loader_dev_config,
  sess: { discord_id?: string | null; script_id?: string | null; key_id?: string | null; roblox_id?: string | null },
): boolean {

  if (!cfg.enabled) return false
  // - admin-only: discord must be the operator. - \\
  if (!sess.discord_id || sess.discord_id !== __OPERATOR_DISCORD_ID) return false
  // - script_ids / key_ids empty ⇒ refuse (must pick the target under test). - \\
  if (cfg.script_ids.length === 0 || cfg.key_ids.length === 0) return false
  if (!sess.script_id || !cfg.script_ids.includes(sess.script_id)) return false
  if (!sess.key_id    || !cfg.key_ids.includes(sess.key_id))       return false
  // - roblox_ids empty ⇒ allow any; otherwise must match (soft-filter, client-supplied UserId). - \\
  if (cfg.roblox_ids.length > 0 && (!sess.roblox_id || !cfg.roblox_ids.includes(sess.roblox_id))) return false
  return true

}
