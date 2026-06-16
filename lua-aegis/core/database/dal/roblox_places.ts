import { get_supabase } from '@core/database/supabase'
import { get_redis }    from '@core/cache/redis'

// - roblox place name cache DAL - \\
// - cache TTL: 7 days — staleness is acceptable for game names - \\
// - fetch: economy.roblox.com/v2/assets/{id}/details — public, no auth required - \\

const __cache_ttl_ms      = 7 * 24 * 60 * 60 * 1000
const __roblox_asset_api  = 'https://economy.roblox.com/v2/assets'

// - place → universe (game) resolution, for deduping analytics by game instead of place. one universe - \\
// - holds many places (e.g. CDID = Jawa Timur + Car Driving + Seasonal Map), so grouping by place_id  - \\
// - double-counts. cached in Redis (7d) — null-safe: no Redis / api down → caller falls back to       - \\
// - per-place. apis: place→universeId then games?universeIds= (both public, no auth, batchable).      - \\
const __universe_ttl_s            = 7 * 24 * 60 * 60
const __redis_universe_prefix     = 'rbxuni:'
const __roblox_place_universe_api = 'https://apis.roblox.com/universes/v1/places'
const __roblox_games_api          = 'https://games.roblox.com/v1/games'
const __games_batch_size          = 50

export interface place_universe {
  universe_id  : string
  name         : string
  root_place_id: number
}

interface __roblox_asset_detail {
  AssetId : number
  Name    : string
}

/**
 * @description resolve roblox place names for a list of place ids.
 *   reads from local cache first; for misses, fetches from economy api in parallel.
 *   persists resolved names to cache; unresolved ids fall back to Place #id (not cached).
 * @param {string[]} place_ids
 * @returns {Promise<Map<string, string>>} place_id → place name
 */
export async function resolve_place_names(place_ids: string[]): Promise<Map<string, string>> {

  const result = new Map<string, string>()
  if (!place_ids.length) return result

  // - read existing cache rows - \\
  const { data: cached_rows } = await get_supabase()
    .from('roblox_place_cache')
    .select('place_id, place_name, fetched_at')
    .in('place_id', place_ids)

  const stale_ids : string[] = []
  const fresh_ids = new Set<string>()

  for (const row of (cached_rows ?? [])) {
    const age = Date.now() - new Date(row.fetched_at as string).getTime()
    if (age < __cache_ttl_ms) {
      result.set(row.place_id as string, row.place_name as string)
      fresh_ids.add(row.place_id as string)
    } else {
      stale_ids.push(row.place_id as string)
    }
  }

  const miss_ids = [
    ...place_ids.filter(id => !fresh_ids.has(id) && !stale_ids.includes(id)),
    ...stale_ids,
  ]

  if (!miss_ids.length) return result

  // - parallel fetch from economy api — one request per miss_id - \\
  try {

    const fetch_results = await Promise.all(
      miss_ids.map(async (place_id) => {
        try {
          // - SECURITY: only fetch NUMERIC place ids. place_id can originate from loader-supplied   - \\
          // - session_info.pid, which v9.auth_start stores without the /^\d+$/ guard auth_init       - \\
          // - applies — a non-numeric value would inject an attacker-chosen path/query into the      - \\
          // - economy.roblox.com URL. reject here; non-numeric ids fall through to the Place #id      - \\
          // - label below. encodeURIComponent is belt-and-suspenders once the id is known numeric.    - \\
          if (!/^\d{1,20}$/.test(place_id)) return null
          const res = await fetch(
            `${__roblox_asset_api}/${encodeURIComponent(place_id)}/details`,
            { headers: { 'Accept': 'application/json' }, signal: AbortSignal.timeout(5000) },
          )
          if (!res.ok) return null
          const body = await res.json() as __roblox_asset_detail
          if (!body.Name) return null
          return { place_id, name: body.Name }
        } catch {
          return null
        }
      }),
    )

    // - collect resolved names and build upsert batch - \\
    const upsert_rows: { place_id: string; place_name: string; fetched_at: string }[] = []

    for (const r of fetch_results) {
      if (!r) continue
      result.set(r.place_id, r.name)
      upsert_rows.push({ place_id: r.place_id, place_name: r.name, fetched_at: new Date().toISOString() })
    }

    if (upsert_rows.length) {
      await get_supabase()
        .from('roblox_place_cache')
        .upsert(upsert_rows, { onConflict: 'place_id' })
    }

  } catch {
    // - roblox api unreachable — fall back to Place #id labels - \\
  }

  // - fill any remaining misses with fallback label - \\
  for (const id of miss_ids) {
    if (!result.has(id)) result.set(id, `Place #${id}`)
  }

  return result

}

/**
 * @description resolve roblox place ids to their parent universe (game) so analytics can dedupe by
 *   game instead of by individual place. reads a Redis cache first; for misses, looks up each
 *   place's universeId then batch-fetches the universe name + rootPlaceId from the games api, and
 *   caches the result (7d). fully null-safe: when Redis is unset or any Roblox api call fails, the
 *   affected place is simply omitted from the result and the caller keeps the per-place row.
 * @param {string[]} place_ids
 * @returns {Promise<Map<string, place_universe>>} place_id → { universe_id, name, root_place_id }
 */
export async function resolve_place_universes(place_ids: string[]): Promise<Map<string, place_universe>> {

  const result = new Map<string, place_universe>()
  if (!place_ids.length) return result

  // - SECURITY: place_id is loader-supplied (session_info.pid) and gets interpolated into a Roblox - \\
  // - api URL below — reject anything non-numeric before it can inject a path/query. mirrors the    - \\
  // - same guard in resolve_place_names.                                                             - \\
  const __numeric = place_ids.filter(id => /^\d{1,20}$/.test(id))
  if (!__numeric.length) return result

  const __redis = get_redis()

  // - 1. cache read (one mget). redis null / error → treat every id as a miss. - \\
  const __miss: string[] = []
  if (__redis) {
    try {
      const __vals = await __redis.mget(...__numeric.map(id => __redis_universe_prefix + id))
      __numeric.forEach((id, i) => {
        const raw = __vals[i]
        if (raw) {
          try {
            const parsed = JSON.parse(raw) as place_universe
            if (parsed && parsed.universe_id) { result.set(id, parsed); return }
          } catch { /* corrupt cache entry → re-resolve below */ }
        }
        __miss.push(id)
      })
    } catch {
      __miss.length = 0
      __miss.push(...__numeric)
    }
  } else {
    __miss.push(...__numeric)
  }

  if (!__miss.length) return result

  // - 2. place → universeId (parallel, one call per miss, 5s timeout each). - \\
  let __place_to_uni: Array<{ place_id: string; universe_id: string } | null> = []
  try {
    __place_to_uni = await Promise.all(__miss.map(async (place_id) => {
      try {
        const res = await fetch(
          `${__roblox_place_universe_api}/${encodeURIComponent(place_id)}/universe`,
          { headers: { 'Accept': 'application/json' }, signal: AbortSignal.timeout(5000) },
        )
        if (!res.ok) return null
        const body = await res.json() as { universeId?: number }
        if (body.universeId == null) return null
        return { place_id, universe_id: String(body.universeId) }
      } catch {
        return null
      }
    }))
  } catch {
    __place_to_uni = []
  }

  // - distinct universe ids → batch the games api for name + rootPlaceId (icon source). - \\
  const __uni_ids = Array.from(new Set(__place_to_uni.filter(Boolean).map(x => x!.universe_id)))
  if (!__uni_ids.length) return result

  const __uni_details = new Map<string, { name: string; root_place_id: number }>()
  for (let i = 0; i < __uni_ids.length; i += __games_batch_size) {
    const __chunk = __uni_ids.slice(i, i + __games_batch_size)
    try {
      const res = await fetch(
        `${__roblox_games_api}?universeIds=${__chunk.join(',')}`,
        { headers: { 'Accept': 'application/json' }, signal: AbortSignal.timeout(5000) },
      )
      if (!res.ok) continue
      const body = await res.json() as { data?: Array<{ id: number; name?: string; rootPlaceId?: number }> }
      for (const g of (body.data ?? [])) {
        if (g.name && g.rootPlaceId != null) {
          __uni_details.set(String(g.id), { name: g.name, root_place_id: g.rootPlaceId })
        }
      }
    } catch {
      // - games api unreachable for this chunk → those universes stay unresolved (per-place fallback) - \\
    }
  }

  // - 3. stitch place_id → universe entry + write-through to Redis (best-effort pipeline). - \\
  const __pipe = __redis ? __redis.pipeline() : null
  for (const x of __place_to_uni) {
    if (!x) continue
    const det = __uni_details.get(x.universe_id)
    if (!det) continue
    const entry: place_universe = { universe_id: x.universe_id, name: det.name, root_place_id: det.root_place_id }
    result.set(x.place_id, entry)
    if (__pipe) __pipe.set(__redis_universe_prefix + x.place_id, JSON.stringify(entry), 'EX', __universe_ttl_s)
  }
  if (__pipe) { try { await __pipe.exec() } catch { /* cache write is best-effort */ } }

  return result

}
