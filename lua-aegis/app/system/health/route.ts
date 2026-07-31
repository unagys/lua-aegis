import { NextResponse }    from 'next/server'
import { get_supabase }    from '@core/database/supabase'
import { get_redis }       from '@core/cache/redis'
import { has_master_key }  from '@core/security/discord_token_cipher'
import { loader_contract } from '@core/loader/loader_version'

// - probe deadline: health must stay fast; a hanging DB/Redis must not hang the endpoint. - \\
const __probe_timeout_ms = 1500

/**
 * @description wrap a probe with a deadline; resolves false on timeout or throw (never rejects).
 * @param {Promise<boolean>} p - probe resolving true when the component is healthy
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
 * @description check the DB is reachable with a light head query (zero rows pulled).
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
 * @description check Redis is reachable with PING. a null client (Redis disabled) counts as healthy.
 * @returns {Promise<boolean>}
 */
async function __probe_redis(): Promise<boolean> {

  const r = get_redis()
  if (!r) return true
  const pong = await r.ping()
  return pong === 'PONG'

}

/**
 * @description GET /system/health — liveness plus DB/Redis probes. `isdown` still comes only from
 *   SYSTEM_DOWN (manual maintenance) so loader node-select is not tripped by a transient blip.
 *   `healthy` follows the probes; `message` names the first component that is down. `secrets`
 *   reports whether the at-rest cipher has a master key — it is deliberately NOT folded into
 *   `healthy`, because loader routing must not swing on a payments-side misconfiguration.
 *   `loader_contract` exposes only non-secret compatibility gates for regional routing checks.
 * @returns {NextResponse}
 */
export async function GET(): Promise<NextResponse> {

  const is_down = process.env.SYSTEM_DOWN === 'true'

  const [db, redis] = await Promise.all([
    __with_deadline(__probe_db()),
    __with_deadline(__probe_redis()),
  ])

  // - without BOT_API_KEY_SECRET every stored secret reads back as null: gateway credentials, Discord - \\
  // - tokens and webhook URLs all fail closed and silently. make that state loud.                      - \\
  const secrets = has_master_key()
  if (!secrets) console.log('[ - HEALTH - ] BOT_API_KEY_SECRET missing — stored gateway credentials and Discord tokens cannot be decrypted')

  const healthy = !is_down && db && redis

  // - first component down wins the message; the maintenance flag takes priority. - \\
  const message = is_down ? 'API is under maintenance.'
    : !db    ? 'Database is down'
    : !redis ? 'Redis is down'
    : !secrets ? 'API is up, but the secret cipher has no master key.'
    : 'API is up.'

  return NextResponse.json({
    apiversion      : 'v3',
    isdown          : is_down,
    healthy,
    secrets,
    loader_contract : loader_contract(),
    message,
  }, { headers: { 'Cache-Control': 'no-store' } })

}
