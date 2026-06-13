import { get_redis }            from '@core/cache/redis'
import { publish_invalidate }    from '@core/cache/regional_publish'
import type { project_settings } from '@/models/db'

// - Redis cache for `project_settings_by_id` — read on every /api/v9/auth_init (×1) and             - \\
// - /api/v9/auth_start (×1-2), plus the v3 user-lookup / user-actions controllers. project settings  - \\
// - change rarely (owner edits via dashboard), and the ONLY writer is `project_update` in            - \\
// - dal/projects.ts, which calls project_settings_cache_invalidate — so staleness is impossible      - \\
// - under normal operation. 5-min TTL is just the safety-net ceiling if an invalidation ever fails.  - \\
// -                                                                                                    - \\
// - the cached value is the MERGED settings (defaults ++ row JSONB) — byte-for-byte what the DAL      - \\
// - returns — so callers see no behavioural difference between a hit and a miss.                       - \\

const __KEY   = (id: string) => `project:settings:${id}`
const __TTL_S = 5 * 60

/**
 * @description try to fetch cached merged project settings by project id. null on miss / Redis down.
 * @param {string} project_id
 * @returns {Promise<project_settings | null>}
 */
export async function project_settings_cache_get(project_id: string): Promise<project_settings | null> {

  const redis = get_redis()
  if (!redis) return null
  try {
    const raw = await redis.get(__KEY(project_id))
    return raw ? (JSON.parse(raw) as project_settings) : null
  } catch { return null }

}

/**
 * @description seed cache after a DB read.
 * @param {string} project_id
 * @param {project_settings} settings - the merged settings object
 * @returns {Promise<void>}
 */
export async function project_settings_cache_seed(project_id: string, settings: project_settings): Promise<void> {

  const redis = get_redis()
  if (!redis) return
  try {
    await redis.set(__KEY(project_id), JSON.stringify(settings), 'EX', __TTL_S)
  } catch { /* swallow */ }

}

/**
 * @description invalidate cached settings for a project. called from project_update — the single
 *   path that writes projects.settings — so the next read re-fetches fresh from DB.
 * @param {string} project_id
 * @param {boolean} [propagate] - broadcast evict ke box regional lain (default true). subscriber
 *   lintas-region manggil dgn false biar gak echo-storm. self-gated: no-op kalau regional_auth OFF.
 * @returns {Promise<void>}
 */
export async function project_settings_cache_invalidate(project_id: string, propagate = true): Promise<void> {

  const redis = get_redis()
  if (!redis) return
  try { await redis.del(__KEY(project_id)) } catch { /* swallow */ }
  if (propagate) publish_invalidate('project_settings', project_id)

}
