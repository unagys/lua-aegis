import { get_redis }    from '@core/cache/redis'
import type { script_row } from '@/models/db'

// - Redis cache for `script_by_id` — hot read on every /api/v9/auth_init + /v9/script_serve.       - \\
// - script rows change rarely (owner edits via dashboard, or scheduled-restart bumps), so 1-hour    - \\
// - TTL is safe. mutations (script_update, script_set_status, script_delete, etc.) call            - \\
// - script_cache_invalidate to evict stale entries.                                                  - \\
// -                                                                                                   - \\
// - Egress impact at scale: every uncached /auth_init hits PG with ~2 KB SELECT. at 100K            - \\
// - sessions/day = 200 MB/day = 6 GB/month. Cached: same row served from Redis in <1ms with zero     - \\
// - Supabase egress.                                                                                  - \\

const __KEY    = (id: string) => `script:id:${id}`
const __TTL_S  = 60 * 60       // - 1 hour. owner edits invalidate explicitly so cache staleness     - \\
                               // - window is bounded by mutation rate, not TTL.                       - \\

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
 * @returns {Promise<void>}
 */
export async function script_cache_invalidate(id: string): Promise<void> {

  const redis = get_redis()
  if (!redis) return
  try { await redis.del(__KEY(id)) } catch { /* swallow */ }

}
