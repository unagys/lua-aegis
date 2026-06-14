import { NextRequest, NextResponse } from 'next/server'
import { __auth_uuid_re }            from '@/lib/constants'
import { get_redis }                 from '@core/cache/redis'
import { pf_key_is_valid }           from '@core/auth/key_validity'
import { pf_rate_ok,
         pf_place_for_job,
         pf_query }                  from '@core/cache/pet_finder_store'
import { pf_open, pf_seal,
         pf_response }               from './_pf_envelope'
import type { pf_get_body,
              pet_server_result }    from './v1.pet_finder.models'

// - GET /api/v1/pet_finder/get — list servers (same game as the caller) that currently hold a target - \\
// - pet by name OR tier, so the hub can one-click teleport. wire: ?k=<script_key>&d=<sealed>. results - \\
// - are scoped to the caller's place_id (derived from their own latest sync via exclude_job) so a     - \\
// - match never teleports the player into a different game. response is a sealed { servers }.          - \\

const __key_len        = 32
const __max_d_chars    = 8 * 1024                        // - stays under nginx's 8K request-line buffer - \\
const __max_terms      = 25                              // - cap names[]/tiers[] each (anti index-fanout) - \\
const __max_name_len   = 64                              // - must match the sync caps so hashes align     - \\
const __max_tier_len   = 32
const __max_results    = 25                              // - hard ceiling on `max`                        - \\
const __max_age_s      = 120                             // - hard ceiling on `max_age` (= record TTL)     - \\
const __default_max    = 25
const __default_age_s  = 90
const __rate_window_s  = 20                              // - rate-limit window                            - \\
const __rate_max       = 60                              // - 60 gets / 20s per key                        - \\

/**
 * @description handle GET /api/v1/pet_finder/get. validates the caller key (cached), opens the sealed
 *   payload, scopes results to the caller's game, and returns matching servers ordered by player
 *   count. always returns a sealed { servers } (empty on any miss/failure) so the hub can decode it.
 * @param {NextRequest} req
 * @returns {Promise<NextResponse>}
 */
export async function handle_v1_pet_finder_get(req: NextRequest): Promise<NextResponse> {

  const __qs = req.nextUrl.searchParams
  const k    = __qs.get('k') ?? ''
  const d    = __qs.get('d') ?? ''

  const __empty = () => pf_response(pf_seal({ servers: [] as pet_server_result[] }, k))

  try {
    if (k.length !== __key_len)         return __empty()
    if (!d || d.length > __max_d_chars) return __empty()

    // - Redis-only feature: no Redis configured → off, never fall through to Supabase. - \\
    if (!get_redis())                   return __empty()

    if (!(await pf_rate_ok('get', k.slice(0, 16), __rate_window_s, __rate_max))) return __empty()
    if (!(await pf_key_is_valid(k)))    return __empty()

    const __opened = await pf_open<pf_get_body>(d, k, 'pf_get')
    if (!__opened.ok)                   return __empty()

    const __names = __clean_terms(__opened.body.names, __max_name_len)
    const __tiers = __clean_terms(__opened.body.tiers, __max_tier_len)
    if (__names.length === 0 && __tiers.length === 0) return __empty()

    // - exclude_job is the caller's own JobId; it doubles as the scope anchor. without a valid one we - \\
    // - can't pin a place, so return empty (per-game scoping is intentional).                          - \\
    const __exclude = typeof __opened.body.exclude_job === 'string' ? __opened.body.exclude_job : ''
    if (!__auth_uuid_re.test(__exclude)) return __empty()

    const __place = await pf_place_for_job(__exclude)
    if (__place === null)               return __empty()

    const __servers = await pf_query({
      place_id   : __place,
      names      : __names,
      tiers      : __tiers,
      exclude_job: __exclude,
      max_age_s  : __clamp_int(__opened.body.max_age, 1, __max_age_s, __default_age_s),
      max        : __clamp_int(__opened.body.max,     1, __max_results, __default_max),
    })

    return pf_response(pf_seal({ servers: __servers }, k))
  } catch (e) {
    console.log('[ - PET_FINDER_GET - ] unexpected error:', (e as Error).message)
    return __empty()
  }

}

/**
 * @description sanitize an untrusted string[] of match terms: keep non-empty trimmed strings, bound
 *   each to max_len (so the hash bucket aligns with sync), cap the list to __max_terms, and dedupe.
 * @param {unknown} value   - candidate names[] / tiers[]
 * @param {number}  max_len - per-term length cap
 * @returns {string[]}
 */
function __clean_terms(value: unknown, max_len: number): string[] {

  if (!Array.isArray(value)) return []
  const __out  = new Set<string>()
  for (const __v of value) {
    if (__out.size >= __max_terms) break
    if (typeof __v !== 'string') continue
    const __t = __v.trim()
    if (!__t) continue
    __out.add(__t.slice(0, max_len))
  }
  return Array.from(__out)

}

/**
 * @description coerce an untrusted value into an integer clamped to [min, max], falling back to
 *   `fallback` when it isn't a finite number.
 * @param {unknown} value
 * @param {number}  min
 * @param {number}  max
 * @param {number}  fallback
 * @returns {number}
 */
function __clamp_int(value: unknown, min: number, max: number, fallback: number): number {

  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback
  return Math.min(max, Math.max(min, Math.floor(value)))

}
