import { NextRequest, NextResponse }    from 'next/server'
import * as rate_limit                  from '@core/security/rateLimit'
import * as middleware                  from '@core/security/requestGuard'
import * as models                      from '@/models'
import { __rl_api_public }              from '@/lib/constants'

// - thin Roblox proxy: fetches public username + display_name + headshot avatar URL.        - \\
// - response is cached in-memory for 1h to avoid hammering the Roblox API.                  - \\
// - mirrors the Discord proxy at controller/v3/discord/v3.discord_user.controller.ts.       - \\

const __roblox_id_re      = /^\d{1,16}$/
const __cache_ttl_ms      = 60 * 60 * 1000
const __users_api         = 'https://users.roblox.com/v1/users'
const __thumbnails_api    = 'https://thumbnails.roblox.com/v1/users/avatar-headshot'

interface __cached {
  body   : Record<string, unknown>
  expires: number
}

const __cache     = new Map<string, __cached>()
// - LRU cap: same rationale as the Discord proxy — bound RAM usage so a malicious caller blasting - \\
// - random IDs can't grow the heap unbounded.                                                       - \\
const __cache_cap = 10_000

function __cache_put(key: string, value: __cached): void {
  if (__cache.has(key)) __cache.delete(key)
  else if (__cache.size >= __cache_cap) {
    const __oldest = __cache.keys().next().value
    if (__oldest !== undefined) __cache.delete(__oldest)
  }
  __cache.set(key, value)
}

interface __roblox_user_resp {
  id          : number
  name        : string
  displayName : string
}

interface __roblox_thumb_resp {
  data?: { targetId: number; imageUrl: string }[]
}

/**
 * @description fetch user JSON from users.roblox.com. throws on non-2xx.
 * @param {string} roblox_id
 * @returns {Promise<__roblox_user_resp>}
 */
async function __fetch_user(roblox_id: string): Promise<__roblox_user_resp> {

  const res = await fetch(`${__users_api}/${roblox_id}`, {
    headers: { Accept: 'application/json' },
    signal : AbortSignal.timeout(5000),
  })
  if (!res.ok) throw new Error(`Roblox users API ${res.status}`)
  return res.json() as Promise<__roblox_user_resp>

}

/**
 * @description fetch headshot URL from thumbnails.roblox.com (best-effort, returns fallback URL on failure)
 * @param {string} roblox_id
 * @returns {Promise<string>}
 */
async function __fetch_avatar(roblox_id: string): Promise<string> {

  const __fallback = `https://www.roblox.com/headshot-thumbnail/image?userId=${roblox_id}&width=150&height=150&format=png`
  try {
    const res = await fetch(
      `${__thumbnails_api}?userIds=${roblox_id}&size=150x150&format=Png&isCircular=false`,
      { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(5000) },
    )
    if (!res.ok) return __fallback
    const body = await res.json() as __roblox_thumb_resp
    const url  = body.data?.[0]?.imageUrl
    return typeof url === 'string' && url.length > 0 ? url : __fallback
  } catch {
    return __fallback
  }

}

export interface roblox_user_lookup_result {
  id          : string
  username    : string
  display_name: string
  avatar_url  : string
}

/**
 * @description shared core: cached Roblox user lookup. resolves the numeric roblox uid into
 *   a username + display_name + headshot avatar URL. shares the same 1h LRU cache as the public
 *   HTTP route below. returns null when the uid is malformed or Roblox 404s — callers should
 *   degrade gracefully.
 * @param {string} roblox_id
 * @returns {Promise<roblox_user_lookup_result | null>}
 */
export async function roblox_user_lookup(roblox_id: string): Promise<roblox_user_lookup_result | null> {

  if (!__roblox_id_re.test(roblox_id)) return null

  const __now    = Date.now()
  const __cached = __cache.get(roblox_id)
  if (__cached && __cached.expires > __now) {
    return __cached.body as unknown as roblox_user_lookup_result
  }

  let user: __roblox_user_resp
  try {
    user = await __fetch_user(roblox_id)
  } catch (e) {
    console.log('[ - ROBLOX_USER_LOOKUP - ] fetch failed:', (e as Error).message)
    return null
  }

  const avatar_url = await __fetch_avatar(roblox_id)

  const body: roblox_user_lookup_result = {
    id          : String(user.id),
    username    : user.name,
    display_name: user.displayName || user.name,
    avatar_url,
  }

  __cache_put(roblox_id, { body: body as unknown as Record<string, unknown>, expires: __now + __cache_ttl_ms })

  return body

}

/**
 * @description GET /api/v3/roblox/user/:roblox_id — proxy + cache for Roblox user lookups.
 *   returns username + display_name + avatar_url. used by dashboard "Active Sessions" tab to
 *   show real Roblox identity instead of just the numeric uid stored on the session row.
 * @param {NextRequest} req
 * @param {{ roblox_id: string }} params
 * @returns {Promise<NextResponse>} 200 { user } | 4xx
 */
export async function handle_roblox_user(

  req   : NextRequest,
  params: { roblox_id: string },

): Promise<NextResponse> {

  const ip   = middleware.get_client_ip(req)
  const rl   = rate_limit.check_rate_limit(`roblox_user:${ip}`, __rl_api_public.window_ms, __rl_api_public.max)
  const hdrs = rate_limit.rate_limit_headers(__rl_api_public.max, rl.remaining, rl.reset_ms)

  if (!rl.allowed) {
    return NextResponse.json(models.err_response('Rate limit exceeded', 'RATE_LIMIT'), { status: 429, headers: hdrs })
  }

  if (!__roblox_id_re.test(params.roblox_id)) {
    return NextResponse.json(models.err_response('Invalid Roblox ID', 'VALIDATION'), { status: 422, headers: hdrs })
  }

  // - cache hit short-circuit (lookup helper would also hit cache, but we want the `cached:true` flag) - \\
  const __now    = Date.now()
  const __cached = __cache.get(params.roblox_id)
  if (__cached && __cached.expires > __now) {
    return NextResponse.json(models.ok_response({ user: __cached.body, cached: true }), { status: 200, headers: hdrs })
  }

  const body = await roblox_user_lookup(params.roblox_id)
  if (!body) {
    return NextResponse.json(models.err_response('Roblox user not found', 'NOT_FOUND'), { status: 404, headers: hdrs })
  }

  return NextResponse.json(
    models.ok_response({ user: body, cached: false }),
    { status: 200, headers: hdrs },
  )

}
