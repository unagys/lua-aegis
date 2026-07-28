import { NextRequest, NextResponse } from 'next/server'
import * as jose                      from 'jose'
import * as rate_limit                from '@core/security/rateLimit'
import * as middleware                from '@core/security/requestGuard'
import { discord_avatar_url }         from '@/lib/discord_avatar'
import { __rl_api_public }            from '@/lib/constants'
import { invite_config_by_token }     from '@core/database/dal/invite_configs'
import { invite_base_url,
         invite_jwt_secret,
         __invite_visitor_cookie,
         __invite_state_cookie }      from '@/controller/v3/invites/_invite_common'

// - end-user Discord OAuth for the /invite/<slug> page. scope `identify` only — this never creates a    - \\
// - lua-aegis account. mints the shared visitor cookie (__aegis_rwd_dc_user) so read_visitor_discord()  - \\
// - reads it back. one Discord redirect_uri to register: <app_url>/api/v3/invites/oauth/callback.        - \\

const __discord_client_id     = process.env.DISCORD_CLIENT_ID     ?? ''
const __discord_client_secret = process.env.DISCORD_CLIENT_SECRET ?? ''

const __discord_auth_url  = 'https://discord.com/api/oauth2/authorize'
const __discord_token_url = 'https://discord.com/api/oauth2/token'
const __discord_user_url  = 'https://discord.com/api/users/@me'
const __discord_scope     = 'identify'

const __state_ttl_s        = 300
const __visitor_cookie_ttl = 24 * 60 * 60

function redirect_uri(): string { return `${invite_base_url()}/api/v3/invites/oauth/callback` }

/**
 * @description GET /api/v3/invites/oauth/start?token=<slug_token> — send the visitor to Discord authorize.
 * @param {NextRequest} req
 * @returns {Promise<NextResponse>}
 */
export async function handle_invite_oauth_start(req: NextRequest): Promise<NextResponse> {

  const ip = middleware.get_client_ip(req)
  const rl = rate_limit.check_rate_limit(`invite_oauth_start:${ip}`, __rl_api_public.window_ms, __rl_api_public.max)
  if (!rl.allowed) return new NextResponse('rate limit exceeded', { status: 429 })

  const token = req.nextUrl.searchParams.get('token') ?? ''
  const cfg   = await invite_config_by_token(token).catch(() => null)
  if (!cfg || !cfg.enabled)  return new NextResponse('invite not found', { status: 404 })
  if (!__discord_client_id)  return new NextResponse('Discord OAuth not configured', { status: 500 })

  const nonce = crypto.randomUUID()
  const state = await new jose.SignJWT({ slug_token: cfg.slug_token, slug: cfg.slug, nonce, purpose: 'invite_oauth' })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuedAt()
    .setExpirationTime(`${__state_ttl_s}s`)
    .sign(invite_jwt_secret())

  const url = new URL(__discord_auth_url)
  url.searchParams.set('client_id'    , __discord_client_id)
  url.searchParams.set('redirect_uri' , redirect_uri())
  url.searchParams.set('response_type', 'code')
  url.searchParams.set('scope'        , __discord_scope)
  url.searchParams.set('state'        , state)

  const res = NextResponse.redirect(url, { status: 302 })
  res.cookies.set(__invite_state_cookie, nonce, {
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
 * @description GET /api/v3/invites/oauth/callback?code=&state= — verify state + nonce, exchange the code,
 *   mint the visitor cookie, and 302 back to /invite/<slug>. `state` is signed + nonce-bound so an
 *   attacker can't forge a redirect target (anti open-redirect).
 * @param {NextRequest} req
 * @returns {Promise<NextResponse>}
 */
export async function handle_invite_oauth_callback(req: NextRequest): Promise<NextResponse> {

  const ip = middleware.get_client_ip(req)
  const rl = rate_limit.check_rate_limit(`invite_oauth_cb:${ip}`, __rl_api_public.window_ms, __rl_api_public.max)
  if (!rl.allowed) return new NextResponse('rate limit exceeded', { status: 429 })

  const code  = req.nextUrl.searchParams.get('code')  ?? ''
  const state = req.nextUrl.searchParams.get('state') ?? ''

  const fail = (slug?: string): NextResponse => {
    const url = new URL(slug ? `/invite/${slug}` : '/', invite_base_url())
    if (slug) url.searchParams.set('oauth_error', '1')
    const r = NextResponse.redirect(url, { status: 302 })
    r.cookies.delete(__invite_state_cookie)
    return r
  }

  if (!code || !state) return fail()

  let slug: string
  try {
    const { payload } = await jose.jwtVerify(state, invite_jwt_secret(), { algorithms: ['HS256'] })
    if (payload.purpose !== 'invite_oauth' || typeof payload.slug !== 'string' || typeof payload.nonce !== 'string') return fail()
    const cookie_nonce = req.cookies.get(__invite_state_cookie)?.value
    if (!cookie_nonce || cookie_nonce !== payload.nonce) return fail(payload.slug)
    slug = payload.slug
  } catch {
    return fail()
  }

  if (!__discord_client_id || !__discord_client_secret) return fail(slug)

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
    if (!tok_res.ok) return fail(slug)
    const tok = await tok_res.json() as { access_token?: string }
    if (!tok.access_token) return fail(slug)
    access_token = tok.access_token
  } catch {
    return fail(slug)
  }

  let me: discord_me_response
  try {
    const me_res = await fetch(__discord_user_url, { headers: { Authorization: `Bearer ${access_token}` } })
    if (!me_res.ok) return fail(slug)
    me = await me_res.json() as discord_me_response
  } catch {
    return fail(slug)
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
    .sign(invite_jwt_secret())

  const out = NextResponse.redirect(new URL(`/invite/${slug}`, invite_base_url()), { status: 302 })
  out.cookies.set(__invite_visitor_cookie, cookie_jwt, {
    httpOnly: true,
    secure  : process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path    : '/',
    maxAge  : __visitor_cookie_ttl,
  })
  out.cookies.delete(__invite_state_cookie)
  return out

}
