import { NextResponse }  from 'next/server'
import { get_supabase }  from '@core/database/supabase'
import { get_redis }     from '@core/cache/redis'

// - probe deadline: health harus cepat; DB/Redis yang hang TIDAK boleh nge-hang endpoint. - \\
const __probe_timeout_ms = 1500

/**
 * @description bungkus promise dengan deadline; resolve false kalau timeout / throw (never reject).
 * @param {Promise<boolean>} p - probe yang ngembaliin true kalau sehat
 * @returns {Promise<boolean>}
 */
async function __with_deadline(p: Promise<boolean>): Promise<boolean> {

  try {
    return await Promise.race([
      p,
      new Promise<boolean>(resolve => setTimeout(() => resolve(false), __probe_timeout_ms)),
    ])
  } catch {
    return false
  }

}

/**
 * @description cek DB reachable lewat query head ringan (nol baris ditarik).
 * @returns {Promise<boolean>}
 */
async function __probe_db(): Promise<boolean> {

  const { error } = await get_supabase()
    .from('roblox_place_cache')
    .select('place_id', { count: 'exact', head: true })
    .limit(1)
  return !error

}

/**
 * @description cek Redis reachable lewat PING. null client (Redis dimatiin) dianggap sehat (by-design fallback). - \\
 * @returns {Promise<boolean>}
 */
async function __probe_redis(): Promise<boolean> {

  const r = get_redis()
  if (!r) return true
  const pong = await r.ping()
  return pong === 'PONG'

}

/**
 * @description GET /system/health — liveness + cek DB/Redis. `isdown` TETAP cuma dari SYSTEM_DOWN
 *   (maintenance manual) supaya loader node-select tidak ke-trigger blip transient. `healthy` ikut
 *   hasil probe; `message` nyebut komponen pertama yang down. gak ada field `checks` lagi.
 * @returns {NextResponse}
 */
export async function GET(): Promise<NextResponse> {

  const is_down = process.env.SYSTEM_DOWN === 'true'

  const [db, redis] = await Promise.all([
    __with_deadline(__probe_db()),
    __with_deadline(__probe_redis()),
  ])

  const healthy = !is_down && db && redis

  // - komponen down pertama yang menang pesannya; flag maintenance prioritas. - \\
  const message = is_down ? 'API is under maintenance.'
    : !db    ? 'Database is down'
    : !redis ? 'Redis is down'
    : 'API is up.'

  return NextResponse.json({
    apiversion: 'v3',
    isdown    : is_down,
    healthy,
    message,
  })

}
