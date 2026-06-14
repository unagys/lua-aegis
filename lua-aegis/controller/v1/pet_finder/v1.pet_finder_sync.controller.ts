import { NextRequest, NextResponse } from 'next/server'
import { get_redis }                 from '@core/cache/redis'
import { pf_key_is_valid }           from '@core/auth/key_validity'
import { pf_rate_ok,
         pf_sync_upsert,
         pf_record_hashes }          from '@core/cache/pet_finder_store'
import { pf_publish_sync_event }     from '@core/realtime/pet_finder_hub'
import { pf_open, pf_seal,
         pf_response }               from './_pf_envelope'
import { pf_sanitize_sync,
         __pf_key_len }              from './_pf_sanitize'
import type { pf_sync_body }         from './v1.pet_finder.models'

// - GET /api/v1/pet_finder/sync — write-on-GET. the in-game hub reports the wild pets currently in   - \\
// - its OWN Roblox server so other players can find + teleport to it. wire: ?k=<script_key>&d=<sealed>. - \\
// - everything is Redis-only (no Supabase write) and the response is a sealed { ok } the hub decodes.  - \\
// - after a successful upsert it ALSO publishes a fanout event so live WebSocket subscribers in the    - \\
// - same place get pushed a match instantly — even when this hub reports over HTTP (the WS fallback).  - \\

const __max_d_chars    = 8 * 1024                        // - reject oversized `d` (stays under nginx's 8K request-line buffer) - \\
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
    if (k.length !== __pf_key_len)                 return __fail()
    if (!d || d.length > __max_d_chars)            return __fail()

    // - Redis-only feature: if Redis isn't configured, do NOT fall through to Supabase (key validity - \\
    // - read + PG nonce fallback) — that would defeat the egress goal. feature is simply off.         - \\
    if (!get_redis())                              return __fail()

    // - per-key brake first (cheap, sheds load before crypto). - \\
    if (!(await pf_rate_ok('sync', k.slice(0, 16), __rate_window_s, __rate_max))) return __fail()

    if (!(await pf_key_is_valid(k)))               return __fail()

    const __opened = await pf_open<pf_sync_body>(d, k, 'pf_sync')
    if (!__opened.ok)                              return __fail()

    const __record = pf_sanitize_sync(__opened.body)
    if (!__record)                                 return __fail()

    // - per-job brake: stop a single server instance from spamming the table. - \\
    if (!(await pf_rate_ok('sync_job', __record.job_id, __rate_window_s, __rate_max))) return __fail()

    const __ok = await pf_sync_upsert(__record)
    if (__ok) {
      // - feed the realtime fanout so WS subscribers in this place see this server live. - \\
      const { name_hashes, tier_hashes } = pf_record_hashes(__record)
      pf_publish_sync_event({ place_id: __record.place_id, job_id: __record.job_id, name_hashes, tier_hashes })
    }
    return pf_response(pf_seal({ ok: __ok }, k))
  } catch (e) {
    console.log('[ - PET_FINDER_SYNC - ] unexpected error:', (e as Error).message)
    return __fail()
  }

}
