import { NextRequest, NextResponse } from 'next/server'
import { __auth_uuid_re }            from '@/lib/constants'
import { get_redis }                 from '@core/cache/redis'
import { pf_key_is_valid }           from '@core/auth/key_validity'
import { pf_rate_ok,
         pf_game_for_job,
         pf_query }                  from '@core/cache/pet_finder_store'
import { pf_open, pf_seal,
         pf_response }               from './_pf_envelope'
import { pf_clean_terms, pf_clamp_int,
         __pf_key_len, __pf_max_name_len, __pf_max_tier_len,
         __pf_max_results, __pf_max_age_s,
         __pf_default_max, __pf_default_age_s } from './_pf_sanitize'
import type { pf_get_body,
              pet_server_result }    from './v1.pet_finder.models'

// - GET /api/v1/pet_finder/get — list servers (same game as the caller) that currently hold a target - \\
// - pet by name OR tier, so the hub can one-click teleport. wire: ?k=<script_key>&d=<sealed>. results - \\
// - are scoped to the caller's game_id (UniverseId, derived from their own latest sync via exclude_job) - \\
// - so a match never teleports the player into a different game. response is a sealed { servers }.       - \\

const __max_d_chars    = 8 * 1024                        // - stays under nginx's 8K request-line buffer - \\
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
    if (k.length !== __pf_key_len)      return __empty()
    if (!d || d.length > __max_d_chars) return __empty()

    // - Redis-only feature: no Redis configured → off, never fall through to Supabase. - \\
    if (!get_redis())                   return __empty()

    if (!(await pf_rate_ok('get', k.slice(0, 16), __rate_window_s, __rate_max))) return __empty()
    if (!(await pf_key_is_valid(k)))    return __empty()

    const __opened = await pf_open<pf_get_body>(d, k, 'pf_get')
    if (!__opened.ok)                   return __empty()

    const __names = pf_clean_terms(__opened.body.names, __pf_max_name_len)
    const __tiers = pf_clean_terms(__opened.body.tiers, __pf_max_tier_len)
    if (__names.length === 0 && __tiers.length === 0) return __empty()

    // - exclude_job is the caller's own JobId; it doubles as the scope anchor. without a valid one we - \\
    // - can't pin a place, so return empty (per-game scoping is intentional).                          - \\
    const __exclude = typeof __opened.body.exclude_job === 'string' ? __opened.body.exclude_job : ''
    if (!__auth_uuid_re.test(__exclude)) return __empty()

    const __game = await pf_game_for_job(__exclude)
    if (__game === null)                return __empty()

    const __servers = await pf_query({
      game_id    : __game,
      names      : __names,
      tiers      : __tiers,
      exclude_job: __exclude,
      max_age_s  : pf_clamp_int(__opened.body.max_age, 1, __pf_max_age_s,   __pf_default_age_s),
      max        : pf_clamp_int(__opened.body.max,     1, __pf_max_results, __pf_default_max),
    })

    return pf_response(pf_seal({ servers: __servers }, k))
  } catch (e) {
    console.log('[ - PET_FINDER_GET - ] unexpected error:', (e as Error).message)
    return __empty()
  }

}
