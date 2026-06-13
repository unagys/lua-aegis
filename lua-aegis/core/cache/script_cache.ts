import { get_redis }        from '@core/cache/redis'
import { publish_invalidate } from '@core/cache/regional_publish'
import type { script_row }    from '@/models/db'

// - Redis cache for `script_by_id` — hot read on every /api/v9/auth_init + /v9/script_serve.       - \\
// - script rows change rarely (owner edits via dashboard, or scheduled-restart bumps), so 1-hour    - \\
// - TTL is safe. mutations (script_update, script_set_status, script_delete, etc.) call            - \\
// - script_cache_invalidate to evict stale entries.                                                  - \\
// -                                                                                                   - \\
// - Egress impact at scale: every uncached /auth_init hits PG with ~2 KB SELECT. at 100K            - \\
// - sessions/day = 200 MB/day = 6 GB/month. Cached: same row served from Redis in <1ms with zero     - \\
// - Supabase egress.                                                                                  - \\

const __KEY    = (id: string) => `script:id:${id}`
const __TTL_S  = 5 * 60        // - 5 min. dropped from 1h: even though explicit invalidation runs on  - \\
                               // - every script_* mutation (script_cache_invalidate in dal/projects.ts), - \\
                               // - 1h was the worst-case staleness if invalidation EVER failed (bug,     - \\
                               // - PG hiccup, raw SQL admin edit). 5min keeps the safety-net ceiling     - \\
                               // - tight without meaningfully hurting hit rate on the loader hot path.    - \\

/**
 * @description try to fetch a cached script row by id. returns null on miss / Redis down.
 * @param {string} id
 * @returns {Promise<script_row | null>}
 */
export async function script_cache_get(id: string): Promise<script_row | null> {

  const redis = get_redis()
  if (!redis) return null
  try {
    const raw = await redis.get(__KEY(id))
    return raw ? (JSON.parse(raw) as script_row) : null
  } catch { return null }

}

/**
 * @description seed cache after PG fallback or owner mutation.
 * @param {script_row} row
 * @returns {Promise<void>}
 */
export async function script_cache_seed(row: script_row): Promise<void> {

  const redis = get_redis()
  if (!redis) return
  try {
    await redis.set(__KEY(row.id), JSON.stringify(row), 'EX', __TTL_S)
  } catch { /* swallow */ }

}

/**
 * @description invalidate cache for a specific script id. called on update/delete/status-change/
 *   scheduled-restart-update etc. — every path that mutates a scripts row.
 * @param {string} id
 * @param {boolean} [propagate] - broadcast evict ke box regional lain (default true). subscriber
 *   lintas-region manggil dgn false biar gak echo-storm. self-gated: no-op kalau regional_auth OFF.
 * @returns {Promise<void>}
 */
export async function script_cache_invalidate(id: string, propagate = true): Promise<void> {

  const redis = get_redis()
  if (!redis) return
  try { await redis.del(__KEY(id)) } catch { /* swallow */ }
  if (propagate) publish_invalidate('script', id)

}
