import { get_supabase } from '@core/database/supabase'

// - roblox place name cache DAL - \\
// - cache TTL: 7 days — staleness is acceptable for game names - \\
// - fetch: economy.roblox.com/v2/assets/{id}/details — public, no auth required - \\

const __cache_ttl_ms      = 7 * 24 * 60 * 60 * 1000
const __roblox_asset_api  = 'https://economy.roblox.com/v2/assets'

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
