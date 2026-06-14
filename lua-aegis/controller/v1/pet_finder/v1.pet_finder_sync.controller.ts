import { NextRequest, NextResponse } from 'next/server'
import { __auth_uuid_re }            from '@/lib/constants'
import { get_redis }                 from '@core/cache/redis'
import { pf_key_is_valid }           from '@core/auth/key_validity'
import { pf_rate_ok,
         pf_sync_upsert }            from '@core/cache/pet_finder_store'
import { pf_open, pf_seal,
         pf_response }               from './_pf_envelope'
import type { pf_sync_body,
              pet_entry,
              pet_server_record }    from './v1.pet_finder.models'

// - GET /api/v1/pet_finder/sync — write-on-GET. the in-game hub reports the wild pets currently in   - \\
// - its OWN Roblox server so other players can find + teleport to it. wire: ?k=<script_key>&d=<sealed>. - \\
// - everything is Redis-only (no Supabase write) and the response is a sealed { ok } the hub decodes.  - \\

const __key_len        = 32                              // - script_key length, same as v9 init       - \\
const __max_d_chars    = 8 * 1024                        // - reject oversized `d` (stays under nginx's 8K request-line buffer) - \\
const __max_pets       = 50
const __max_name_len   = 64
const __max_tier_len   = 32
const __player_ceiling = 200
const __rate_window_s  = 20                              // - rate-limit window                          - \\
const __rate_max       = 60                              // - 60 syncs / 20s, per key AND per job        - \\

/**
 * @description handle GET /api/v1/pet_finder/sync. validates the caller key (cached), opens the
 *   sealed payload (AK1 + envelope + single-use nonce), rate-limits per key + per job, clamps the
 *   body, and upserts the server snapshot into Redis with a ~120s TTL. always returns a sealed body
 *   ({ ok: true } on success, { ok: false } otherwise) so the hub can decode regardless of outcome.
 * @param {NextRequest} req
 * @returns {Promise<NextResponse>}
 */
export async function handle_v1_pet_finder_sync(req: NextRequest): Promise<NextResponse> {

  const __qs = req.nextUrl.searchParams
  const k    = __qs.get('k') ?? ''
  const d    = __qs.get('d') ?? ''

  // - whatever happens, the reply is sealed to the caller's k so the hub can always aegis_open it. - \\
  const __fail = () => pf_response(pf_seal({ ok: false }, k))

  try {
    if (k.length !== __key_len)                    return __fail()
    if (!d || d.length > __max_d_chars)            return __fail()

    // - Redis-only feature: if Redis isn't configured, do NOT fall through to Supabase (key validity - \\
    // - read + PG nonce fallback) — that would defeat the egress goal. feature is simply off.         - \\
    if (!get_redis())                              return __fail()

    // - per-key brake first (cheap, sheds load before crypto). - \\
    if (!(await pf_rate_ok('sync', k.slice(0, 16), __rate_window_s, __rate_max))) return __fail()

    if (!(await pf_key_is_valid(k)))               return __fail()

    const __opened = await pf_open<pf_sync_body>(d, k, 'pf_sync')
    if (!__opened.ok)                              return __fail()

    const __record = __sanitize_sync(__opened.body)
    if (!__record)                                 return __fail()

    // - per-job brake: stop a single server instance from spamming the table. - \\
    if (!(await pf_rate_ok('sync_job', __record.job_id, __rate_window_s, __rate_max))) return __fail()

    const __ok = await pf_sync_upsert(__record)
    return pf_response(pf_seal({ ok: __ok }, k))
  } catch (e) {
    console.log('[ - PET_FINDER_SYNC - ] unexpected error:', (e as Error).message)
    return __fail()
  }

}

/**
 * @description validate + clamp an untrusted sync body into a storable record. returns null when a
 *   required field is missing or malformed. pets are capped at 50, names/tiers length-bounded, and
 *   player counts clamped into [0, 200]. stamps updated_at_ms with the server clock.
 * @param {pf_sync_body} body
 * @returns {pet_server_record | null}
 */
function __sanitize_sync(body: pf_sync_body): pet_server_record | null {

  if (!body || typeof body !== 'object') return null

  const __job_id = typeof body.job_id === 'string' ? body.job_id : ''
  if (!__auth_uuid_re.test(__job_id)) return null

  const __place_id = body.place_id
  if (typeof __place_id !== 'number' || !Number.isInteger(__place_id) || __place_id <= 0 || __place_id > 1e16) return null

  const __players     = __clamp_int(body.players,     0, __player_ceiling)
  const __max_players = __clamp_int(body.max_players, 0, __player_ceiling)
  if (__players === null || __max_players === null) return null

  const __pets: pet_entry[] = []
  if (Array.isArray(body.pets)) {
    for (const __p of body.pets) {
      if (__pets.length >= __max_pets) break
      if (!__p || typeof __p !== 'object') continue
      const __name = typeof __p.name === 'string' ? __p.name.trim() : ''
      const __tier = typeof __p.tier === 'string' ? __p.tier.trim() : ''
      if (!__name || !__tier) continue
      __pets.push({ name: __name.slice(0, __max_name_len), tier: __tier.slice(0, __max_tier_len) })
    }
  }

  return {
    job_id       : __job_id,
    place_id     : __place_id,
    players      : __players,
    max_players  : __max_players,
    pets         : __pets,
    updated_at_ms: Date.now(),
  }

}

/**
 * @description coerce an untrusted value into an integer clamped to [min, max], or null when it
 *   isn't a finite number.
 * @param {unknown} value
 * @param {number}  min
 * @param {number}  max
 * @returns {number | null}
 */
function __clamp_int(value: unknown, min: number, max: number): number | null {

  if (typeof value !== 'number' || !Number.isFinite(value)) return null
  const __i = Math.floor(value)
  return Math.min(max, Math.max(min, __i))

}
