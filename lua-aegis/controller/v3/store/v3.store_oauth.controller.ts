import { NextRequest, NextResponse } from 'next/server'
import * as jose                      from 'jose'
import * as env                       from '@/lib/env'
import * as rate_limit                from '@core/security/rateLimit'
import * as middleware                from '@core/security/requestGuard'
import { discord_avatar_url }         from '@/lib/discord_avatar'
import { __rl_api_public }            from '@/lib/constants'
import { get_store_config,
         account_has_marketplace }    from '@/controller/v3/store/_store_common'

// - buyer-side Discord OAuth for the storefront. mints the SAME visitor cookie the rewards flow uses    - \\
// - (__aegis_rwd_dc_user) so read_visitor_discord() reads it back at intent/redeem time. redirect target - \\
// - is /store/<account_uuid>. one Discord redirect_uri to register: <app_url>/api/v3/store/s/oauth/callback. - \\

const __discord_client_id     = process.env.DISCORD_CLIENT_ID     ?? ''
const __discord_client_secret = process.env.DISCORD_CLIENT_SECRET ?? ''

const __discord_auth_url  = 'https://discord.com/api/oauth2/authorize'
const __discord_token_url = 'https://discord.com/api/oauth2/token'
const __discord_user_url  = 'https://discord.com/api/users/@me'
const __discord_scope     = 'identify'

const __state_ttl_s        = 300
const __visitor_cookie_ttl = 24 * 60 * 60
const __visitor_cookie_key = '__aegis_rwd_dc_user'
const __oauth_state_cookie = '__aegis_store_oauth_state'

function base_url(): string { return env.env.app_url.replace(/\/+$/, '') }
function redirect_uri(): string { return `${base_url()}/api/v3/store/s/oauth/callback` }

// - shared secret with the rewards visitor cookie so read_visitor_discord() can verify what we mint. - \\
function jwt_secret(): Uint8Array {

  const __val = process.env.JWT_REWARDS_SECRET
  if (__val && __val.length >= 32) return new TextEncoder().encode(__val)
  return new TextEncoder().encode(env.req_secret('JWT_SECRET', 'dev-secret-change-me'))

}

/**
 * @description GET /api/v3/store/s/[account_uuid]/oauth/start — send the buyer to Discord authorize.
 * @param {NextRequest} req
 * @param {{ account_uuid: string }} params
 * @returns {Promise<NextResponse>}
 */
export async function handle_store_oauth_start(req: NextRequest, params: { account_uuid: string }): Promise<NextResponse> {

  const ip = middleware.get_client_ip(req)
  const rl = rate_limit.check_rate_limit(`store_oauth_start:${ip}`, __rl_api_public.window_ms, __rl_api_public.max)
  if (!rl.allowed) return new NextResponse('rate limit exceeded', { status: 429 })

  const cfg = await get_store_config(params.account_uuid).catch(() => null)
  if (!cfg || !cfg.enabled) return new NextResponse('store not found', { status: 404 })
  // - don't send a buyer to Discord for a store that can't sell — checkout would reject them on return. - \\
  if (!(await account_has_marketplace(params.account_uuid))) return new NextResponse('store not found', { status: 404 })
  if (!__discord_client_id)  return new NextResponse('Discord OAuth not configured', { status: 500 })

  const nonce = crypto.randomUUID()
  const state = await new jose.SignJWT({ account_uuid: params.account_uuid, nonce, purpose: 'store_oauth' })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuedAt()
    .setExpirationTime(`${__state_ttl_s}s`)
    .sign(jwt_secret())

  const url = new URL(__discord_auth_url)
  url.searchParams.set('client_id'    , __discord_client_id)
  url.searchParams.set('redirect_uri' , redirect_uri())
  url.searchParams.set('response_type', 'code')
  url.searchParams.set('scope'        , __discord_scope)
  url.searchParams.set('state'        , state)

  const res = NextResponse.redirect(url, { status: 302 })
  res.cookies.set(__oauth_state_cookie, nonce, {
    httpOnly: true,
    secure  : process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path    : '/',
    maxAge  : __state_ttl_s,
  })
  return res

}

interface discord_me_response {
  id          : string
  username    : string
  global_name?: string | null
  avatar     ?: string | null
}

/**
 * @description GET /api/v3/store/s/oauth/callback?code=&state= — verify state + nonce, exchange the code,
 *   mint the visitor cookie, and 302 back to /store/<account_uuid>.
 * @param {NextRequest} req
 * @returns {Promise<NextResponse>}
 */
export async function handle_store_oauth_callback(req: NextRequest): Promise<NextResponse> {

  const ip = middleware.get_client_ip(req)
  const rl = rate_limit.check_rate_limit(`store_oauth_cb:${ip}`, __rl_api_public.window_ms, __rl_api_public.max)
  if (!rl.allowed) return new NextResponse('rate limit exceeded', { status: 429 })

  const code  = req.nextUrl.searchParams.get('code')  ?? ''
  const state = req.nextUrl.searchParams.get('state') ?? ''

  const fail = (account_uuid?: string): NextResponse => {
    const url = new URL(account_uuid ? `/store/${account_uuid}` : '/', base_url())
    if (account_uuid) url.searchParams.set('oauth_error', '1')
    const r = NextResponse.redirect(url, { status: 302 })
    r.cookies.delete(__oauth_state_cookie)
    return r
  }

  if (!code || !state) return fail()

  let account_uuid: string
  try {
    const { payload } = await jose.jwtVerify(state, jwt_secret(), { algorithms: ['HS256'] })
    if (payload.purpose !== 'store_oauth' || typeof payload.account_uuid !== 'string' || typeof payload.nonce !== 'string') return fail()
    const cookie_nonce = req.cookies.get(__oauth_state_cookie)?.value
    if (!cookie_nonce || cookie_nonce !== payload.nonce) return fail(payload.account_uuid)
    account_uuid = payload.account_uuid
  } catch {
    return fail()
  }

  if (!__discord_client_id || !__discord_client_secret) return fail(account_uuid)

  let access_token: string
  try {
    const tok_res = await fetch(__discord_token_url, {
      method : 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body   : new URLSearchParams({
        client_id    : __discord_client_id,
        client_secret: __discord_client_secret,
        grant_type   : 'authorization_code',
        code,
        redirect_uri : redirect_uri(),
      }),
    })
    if (!tok_res.ok) return fail(account_uuid)
    const tok = await tok_res.json() as { access_token?: string }
    if (!tok.access_token) return fail(account_uuid)
    access_token = tok.access_token
  } catch {
    return fail(account_uuid)
  }

  let me: discord_me_response
  try {
    const me_res = await fetch(__discord_user_url, { headers: { Authorization: `Bearer ${access_token}` } })
    if (!me_res.ok) return fail(account_uuid)
    me = await me_res.json() as discord_me_response
  } catch {
    return fail(account_uuid)
  }

  const cookie_jwt = await new jose.SignJWT({
    discord_id: me.id,
    username  : me.global_name ?? me.username,
    avatar    : discord_avatar_url(me.id, me.avatar ?? null),
    purpose   : 'visitor_oauth',
  })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuedAt()
    .setExpirationTime(`${__visitor_cookie_ttl}s`)
    .sign(jwt_secret())

  const out = NextResponse.redirect(new URL(`/store/${account_uuid}`, base_url()), { status: 302 })
  out.cookies.set(__visitor_cookie_key, cookie_jwt, {
    httpOnly: true,
    secure  : process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path    : '/',
    maxAge  : __visitor_cookie_ttl,
  })
  out.cookies.delete(__oauth_state_cookie)
  return out

}
