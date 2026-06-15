import { __auth_uuid_re }   from '@/lib/constants'
import type { pet_entry,
              pet_server_record } from './v1.pet_finder.models'

// - shared input clamping for the Pet Finder endpoints. ONE copy of the security-critical validation - \\
// - so the HTTP sync/get routes and the WebSocket transport can never drift on what they accept. all  - \\
// - external pet data is hostile: names/tiers are length-bounded, lists capped, ints clamped, ids     - \\
// - shape-checked. these caps must stay aligned across sync + get so the index hash buckets line up.   - \\

export const __pf_key_len        = 32
export const __pf_max_pets       = 50
export const __pf_max_name_len   = 64
export const __pf_max_tier_len   = 32
export const __pf_player_ceiling = 200
export const __pf_price_ceiling  = 1e15    // - wild-pet buy cost upper bound (anti-garbage); display only - \\
export const __pf_max_terms      = 25      // - cap names[]/tiers[] each (anti index-fanout) - \\
export const __pf_max_results    = 25      // - hard ceiling on `max`                         - \\
export const __pf_max_age_s      = 120     // - hard ceiling on `max_age` (= record TTL)      - \\
export const __pf_default_max    = 25
export const __pf_default_age_s  = 90

/**
 * @description coerce an untrusted value into an integer clamped to [min, max], or null when it isn't
 *   a finite number. used for fields where "missing" must reject the whole record (players counts).
 * @param {unknown} value
 * @param {number}  min
 * @param {number}  max
 * @returns {number | null}
 */
export function pf_clamp_int_or_null(value: unknown, min: number, max: number): number | null {

  if (typeof value !== 'number' || !Number.isFinite(value)) return null
  const __i = Math.floor(value)
  return Math.min(max, Math.max(min, __i))

}

/**
 * @description coerce an untrusted value into an integer clamped to [min, max], falling back to
 *   `fallback` when it isn't a finite number. used for optional query knobs (max, max_age).
 * @param {unknown} value
 * @param {number}  min
 * @param {number}  max
 * @param {number}  fallback
 * @returns {number}
 */
export function pf_clamp_int(value: unknown, min: number, max: number, fallback: number): number {

  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback
  return Math.min(max, Math.max(min, Math.floor(value)))

}

/**
 * @description sanitize an untrusted string[] of match terms: keep non-empty trimmed strings, bound
 *   each to max_len (so the hash bucket aligns with sync), cap the list to __pf_max_terms, and dedupe.
 * @param {unknown} value   - candidate names[] / tiers[]
 * @param {number}  max_len - per-term length cap
 * @returns {string[]}
 */
export function pf_clean_terms(value: unknown, max_len: number): string[] {

  if (!Array.isArray(value)) return []
  const __out = new Set<string>()
  for (const __v of value) {
    if (__out.size >= __pf_max_terms) break
    if (typeof __v !== 'string') continue
    const __t = __v.trim()
    if (!__t) continue
    __out.add(__t.slice(0, max_len))
  }
  return Array.from(__out)

}

/**
 * @description validate + clamp an untrusted sync body into a storable record. returns null when a
 *   required field is missing or malformed. pets are capped at 50, names/tiers length-bounded, and
 *   player counts clamped into [0, 200]. stamps updated_at_ms with the server clock.
 * @param {unknown} body
 * @returns {pet_server_record | null}
 */
export function pf_sanitize_sync(body: unknown): pet_server_record | null {

  if (!body || typeof body !== 'object') return null
  const __b = body as Record<string, unknown>

  const __job_id = typeof __b.job_id === 'string' ? __b.job_id : ''
  if (!__auth_uuid_re.test(__job_id)) return null

  const __place_id = __b.place_id
  if (typeof __place_id !== 'number' || !Number.isInteger(__place_id) || __place_id <= 0 || __place_id > 1e16) return null

  // - game_id (UniverseId) is the scope key. older hubs that don't send it fall back to place_id so   - \\
  // - they still work (degrading to the old per-place scoping) until every client carries game.GameId. - \\
  const __game_raw = __b.game_id
  const __game_id  = (typeof __game_raw === 'number' && Number.isInteger(__game_raw) && __game_raw > 0 && __game_raw <= 1e16)
    ? __game_raw
    : __place_id

  const __players     = pf_clamp_int_or_null(__b.players,     0, __pf_player_ceiling)
  const __max_players = pf_clamp_int_or_null(__b.max_players, 0, __pf_player_ceiling)
  if (__players === null || __max_players === null) return null

  const __pets: pet_entry[] = []
  if (Array.isArray(__b.pets)) {
    for (const __p of __b.pets) {
      if (__pets.length >= __pf_max_pets) break
      if (!__p || typeof __p !== 'object') continue
      const __name = typeof __p.name === 'string' ? __p.name.trim() : ''
      const __tier = typeof __p.tier === 'string' ? __p.tier.trim() : ''
      if (!__name || !__tier) continue
      // - price is optional + display-only (never indexed). drop it when absent/garbage. - \\
      const __price = pf_clamp_int_or_null(__p.price, 0, __pf_price_ceiling)
      const __entry: pet_entry = { name: __name.slice(0, __pf_max_name_len), tier: __tier.slice(0, __pf_max_tier_len) }
      if (__price !== null) __entry.price = __price
      __pets.push(__entry)
    }
  }

  return {
    job_id       : __job_id,
    game_id      : __game_id,
    place_id     : __place_id,
    players      : __players,
    max_players  : __max_players,
    pets         : __pets,
    updated_at_ms: Date.now(),
  }

}
