import { NextRequest, NextResponse } from 'next/server'
import * as jose                      from 'jose'
import * as env                        from '@/lib/env'
import * as rate_limit                 from '@core/security/rateLimit'
import * as rewards                    from '@core/database/dal/rewards'
import { discord_avatar_url }          from '@/lib/discord_avatar'
import * as discord_oauth              from '@core/integrations/discord_oauth'
import * as models                     from '@/models'
import { __rl_api_public }             from '@/lib/constants'

// - visitor-side Discord OAuth for the rewards public flow. SEPARATE from the dashboard       - \\
// - sign-in flow at /api/v3/auth/by-discord — that one mints a dashboard JWT session;          - \\
// - this one mints a visitor-scoped cookie that the public reward handlers read to enforce      - \\
// - the per-reward `require_dc_oauth2` setting.                                                  - \\
// -                                                                                                - \\
// - flow:                                                                                            - \\
// -   1. visitor lands on /r/<slug>, sees Sign in with Discord card if the reward is gated           - \\
// -   2. clicks → GET /api/v3/r/<slug>/oauth/discord/start                                            - \\
// -      → 302 to discord.com/oauth2/authorize?scope=identify&state=<signed JWT containing slug>    - \\
// -   3. Discord redirects back to GET /api/v3/r/oauth/discord/callback?code=&state=                - \\
// -   4. verify state JWT → exchange code → fetch /users/@me → set visitor cookie                    - \\
// -   5. 302 back to /r/<slug>                                                                        - \\

const __discord_client_id     = process.env.DISCORD_CLIENT_ID     ?? ''
const __discord_client_secret = process.env.DISCORD_CLIENT_SECRET ?? ''

const __discord_auth_url  = 'https://discord.com/api/oauth2/authorize'
const __discord_token_url = 'https://discord.com/api/oauth2/token'
const __discord_user_url  = 'https://discord.com/api/users/@me'

// - identify scope only. NOT 'email' — visitor flow doesn't need it and broader scopes erode trust. - \\
const __discord_scope = 'identify'

// - state is a short-lived signed JWT (5 min) containing { slug, nonce, purpose }. signed with    - \\
// - JWT_SECRET so it can't be forged. carrying slug in state lets the callback be slug-agnostic    - \\
// - (one registered redirect_uri on Discord's side).                                                - \\
const __state_ttl_s        = 300
const __visitor_cookie_ttl = 24 * 60 * 60       // - visitor stays signed in for 24h - \\
const __visitor_cookie_key = '__aegis_rwd_dc_user'
const __oauth_state_cookie = '__aegis_rwd_oauth_state'

export interface visitor_discord_identity {
  discord_id: string
  username  : string
  avatar    : string | null
}

// !!! HELPERS !!! \\

function get_base_url(): string {

  // - PR-2 4-subdomain split: reward visitor flow (landing + OAuth callback) lives at              - \\
  // - ads.luaegis.net. pre-split this returned app_url, which was correct on a single host; after   - \\
  // - the split, /api/v3/r/* is rejected by main's host filter (404), so the Discord redirect_uri   - \\
  // - AND the post-OAuth success/failure redirect MUST resolve to ads_url. still config-pinned      - \\
  // - (NOT req.headers.host) so an attacker can't poison the OAuth callback URL → open redirect.    - \\
  // - ads_url is prod-required in lib/env.ts (require_url_in_prod), so dev keeps the LAN fallback   - \\
  // - and prod throws loudly if NEXT_PUBLIC_ADS_URL is missing.                                      - \\
  return env.env.ads_url.replace(/\/+$/, '')

}

function get_redirect_uri(): string {

  // - stays at the original path because Discord's OAuth requires an EXACT match against a URL   - \\
  // - registered in the Developer Portal. obfuscating this one would force every owner to update  - \\
  // - their Discord OAuth2 → Redirects entry, which is annoying and breaks existing installs.     - \\
  // - the rest of the reward API is obfuscated; this is the one allowed exception (it's the URL   - \\
  // - Discord itself redirects to, never one a visitor types).                                     - \\
  return `${get_base_url()}/api/v3/r/oauth/discord/callback`

}

// - HIGH-3 fix: separate secret for visitor reward OAuth so a JWT_SECRET leak doesn't also         - \\
// - compromise the reward visitor flow (and vice versa). falls back to JWT_SECRET if                - \\
// - JWT_REWARDS_SECRET is unset — graceful migration, no forced env change on deploy.                - \\
function jwt_rewards_secret(): Uint8Array {

  const __val = process.env.JWT_REWARDS_SECRET
  if (__val && __val.length >= 32) return new TextEncoder().encode(__val)
  return new TextEncoder().encode(env.req_secret('JWT_SECRET', 'dev-secret-change-me'))

}

// - verify visitor cookies/state JWTs: try JWT_REWARDS_SECRET first, then fall back to JWT_SECRET   - \\
// - so cookies minted BEFORE the secret rotation are still accepted during the migration window.    - \\
// - once all visitors have re-OAuth'd (24h TTL on visitor cookie), remove the fallback.             - \\
async function jwt_verify_visitor(raw: string): Promise<jose.JWTVerifyResult | null> {

  try {
    return await jose.jwtVerify(raw, jwt_rewards_secret(), { algorithms: ['HS256'] })
  } catch {
    // - fallback: try old JWT_SECRET in case cookie was minted before rotation - \\
    const __fallback = new TextEncoder().encode(env.req_secret('JWT_SECRET', 'dev-secret-change-me'))
    try {
      return await jose.jwtVerify(raw, __fallback, { algorithms: ['HS256'] })
    } catch {
      return null
    }
  }

}

/**
 * @description read the visitor-side Discord identity from the __aegis_rwd_dc_user cookie.
 *   verifies the JWT signature; returns null when cookie is absent, expired, or tampered.
 *   used by handle_bootstrap / handle_start / handle_my_keys in v3.rewards_public.controller.ts.
 * @param {NextRequest} req
 * @returns {Promise<visitor_discord_identity | null>}
 */
export async function read_visitor_discord(req: NextRequest): Promise<visitor_discord_identity | null> {

  const raw = req.cookies.get(__visitor_cookie_key)?.value
  if (!raw) return null
  try {
    const result = await jwt_verify_visitor(raw)
    if (!result) return null
    const { payload } = result
    if (typeof payload.discord_id !== 'string' || typeof payload.username !== 'string') return null
    return {
      discord_id: payload.discord_id,
      username  : payload.username,
      avatar    : (payload.avatar as string | null | undefined) ?? null,
    }
  } catch {
    return null
  }

}

// !!! /api/v3/r/[slug]/oauth/discord/start !!! \\

/**
 * @description GET /api/v3/r/<slug>/oauth/discord/start — redirect the visitor to Discord's
 *   authorize page. state JWT carries slug + a nonce that's also cookied; callback verifies
 *   both match.
 * @param {NextRequest}       req
 * @param {{ slug: string }}  params
 * @returns {Promise<NextResponse>}
 */
export async function handle_oauth_start(req: NextRequest, params: { slug: string }): Promise<NextResponse> {

  // - retain the rate-limit check before the reward lookup so random-token scans cannot push load - \\
  // - into Redis/Postgres. a broken trusted-proxy config redirects safely and remains logged.     - \\
  const __ip = discord_oauth.resolve_discord_oauth_client_ip(req, 'reward start')
  if (!__ip) {
    const url = new URL('/forbidden', get_base_url())
    url.searchParams.set('oauth_error', 'server_configuration')
    return NextResponse.redirect(url, { status: 302 })
  }
  const __rl = rate_limit.check_rate_limit(`rwd_oauth_start:${__ip}`, __rl_api_public.window_ms, __rl_api_public.max)
  if (!__rl.allowed) return new NextResponse('rate limit exceeded', { status: 429 })

  // - reward must exist + actually require oauth before we send a visitor through. params.slug    - \\
  // - is the opaque slug_token from the URL — look up via reward_by_slug_token so the human-       - \\
  // - friendly slug never appears in the API path.                                                  - \\
  const r = await rewards.reward_by_slug_token(params.slug).catch(() => null)
  if (!r) return new NextResponse('reward not found', { status: 404 })

  if (!__discord_client_id) {
    return new NextResponse('Discord OAuth not configured', { status: 500 })
  }

  // - state JWT carries the REAL slug so the /o/c callback (which doesn't have URL params) can     - \\
  // - look up the reward + redirect back to the right /ad-reward/<slug> page after OAuth. visitor   - \\
  // - never sees the state JWT contents — it's signed + opaque.                                      - \\
  const nonce = crypto.randomUUID()
  const state = await new jose.SignJWT({ slug: r.slug, slug_token: r.slug_token, nonce, purpose: 'visitor_oauth' })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuedAt()
    .setExpirationTime(`${__state_ttl_s}s`)
    .sign(jwt_rewards_secret())

  const url = new URL(__discord_auth_url)
  url.searchParams.set('client_id'    , __discord_client_id)
  url.searchParams.set('redirect_uri' , get_redirect_uri())
  url.searchParams.set('response_type', 'code')
  url.searchParams.set('scope'        , __discord_scope)
  url.searchParams.set('state'        , state)

  const res = NextResponse.redirect(url, { status: 302 })
  // - the cookie nonce is the CSRF anchor — must match the nonce inside the signed state JWT - \\
  // - on callback. signed-state-alone would be replayable; cookie binds it to this visitor.    - \\
  res.cookies.set(__oauth_state_cookie, nonce, {
    httpOnly: true,
    secure  : process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path    : '/',
    maxAge  : __state_ttl_s,
  })
  return res

}

// !!! /api/v3/r/oauth/discord/callback !!! \\

interface discord_me_response {
  id          : string
  username    : string
  global_name?: string | null
  avatar     ?: string | null
}

/**
 * @description GET /api/v3/r/oauth/discord/callback?code=&state= — Discord OAuth callback.
 *   verifies state JWT + cookie nonce, exchanges code, fetches /users/@me, sets visitor cookie,
 *   302s back to /r/<slug>. single global endpoint — slug comes from the state JWT.
 * @param {NextRequest} req
 * @returns {Promise<NextResponse>}
 */
export async function handle_oauth_callback(req: NextRequest): Promise<NextResponse> {

  const code  = req.nextUrl.searchParams.get('code')  ?? ''
  const state = req.nextUrl.searchParams.get('state') ?? ''

  const fail = (reason: string, slug?: string): NextResponse => {

    // - on failure, send the visitor back to the slug if we know it, else /forbidden. attach    - \\
    // - ?oauth_error=<reason> so the landing page can render an inline message.                   - \\
    const url = new URL(slug ? `/ad-reward/${slug}` : '/forbidden', get_base_url())
    if (slug) url.searchParams.set('oauth_error', reason)
    const r = NextResponse.redirect(url, { status: 302 })
    r.cookies.delete(__oauth_state_cookie)
    return r

  }

  // - keep rate limiting ahead of state verification and all Discord calls. a trusted-proxy config - \\
  // - exception remains logged and follows the safe OAuth failure redirect instead of becoming a 500. - \\
  const __ip = discord_oauth.resolve_discord_oauth_client_ip(req, 'reward callback')
  if (!__ip) return fail('server_configuration')
  const __rl = rate_limit.check_rate_limit(`rwd_oauth_cb:${__ip}`, __rl_api_public.window_ms, __rl_api_public.max)
  if (!__rl.allowed) return new NextResponse('rate limit exceeded', { status: 429 })

  if (!code || !state) return fail('missing_code_or_state')

  // - verify state JWT + cookie nonce - \\
  let slug: string
  try {
    const __verified = await jwt_verify_visitor(state)
    if (!__verified) return fail('invalid_state')
    const { payload } = __verified
    if (payload.purpose !== 'visitor_oauth' || typeof payload.slug !== 'string' || typeof payload.nonce !== 'string') {
      return fail('bad_state')
    }
    const cookie_nonce = req.cookies.get(__oauth_state_cookie)?.value
    if (!cookie_nonce || cookie_nonce !== payload.nonce) return fail('csrf_mismatch', payload.slug)
    slug = payload.slug
  } catch {
    return fail('invalid_state')
  }

  if (!__discord_client_id || !__discord_client_secret) return fail('oauth_not_configured', slug)

  // - exchange code → access_token - \\
  let access_token: string
  try {
    const tok_res = await discord_oauth.fetch_discord_oauth(__discord_token_url, {
      method : 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body   : new URLSearchParams({
        client_id    : __discord_client_id,
        client_secret: __discord_client_secret,
        grant_type   : 'authorization_code',
        code,
        redirect_uri : get_redirect_uri(),
      }),
    })
    if (!tok_res.ok) return fail('token_exchange_failed', slug)
    const tok = await tok_res.json() as { access_token?: string }
    if (!tok.access_token) return fail('token_exchange_failed', slug)
    access_token = tok.access_token
  } catch {
    return fail('discord_unreachable', slug)
  }

  // - fetch /users/@me - \\
  let me: discord_me_response
  try {
    const me_res = await discord_oauth.fetch_discord_oauth(__discord_user_url, {
      headers: { Authorization: `Bearer ${access_token}` },
    })
    if (!me_res.ok) return fail('user_fetch_failed', slug)
    me = await me_res.json() as discord_me_response
  } catch {
    return fail('discord_unreachable', slug)
  }

  // - mint the visitor cookie — signed JWT containing the identity fields the landing page  - \\
  // - and the public flow handlers care about. 24h TTL — re-OAuth required after.            - \\
  // -                                                                                          - \\
  // - me.avatar from Discord's /users/@me is the BARE HASH, not a URL. expand it to the full   - \\
  // - CDN URL at save time so every downstream consumer (cookie reader, /finish DB write, the   - \\
  // - users-dashboard renderer) gets a value that's directly usable as <img src>. legacy rows   - \\
  // - with bare hashes are still in the DB; the dashboard normalises them at render time.       - \\
  const cookie_jwt = await new jose.SignJWT({
    discord_id: me.id,
    username  : me.global_name ?? me.username,
    avatar    : discord_avatar_url(me.id, me.avatar ?? null),
    purpose   : 'visitor_oauth',
  })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuedAt()
    .setExpirationTime(`${__visitor_cookie_ttl}s`)
    .sign(jwt_rewards_secret())

  const out = NextResponse.redirect(new URL(`/ad-reward/${slug}`, get_base_url()), { status: 302 })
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

// !!! /api/v3/r/<slug>/o/out — visitor logout !!! \\

/**
 * @description POST /api/v3/r/<slug>/o/out — clears the visitor's Discord identity cookie so the
 *   reward page drops back to the signed-out (sign-in) state. slug-agnostic; the cookie is global.
 * @param {NextRequest} _req - incoming request (unused; the cookie is cleared regardless)
 * @returns {Promise<NextResponse>}
 */
export async function handle_visitor_logout(_req: NextRequest): Promise<NextResponse> {

  const res = NextResponse.json(models.msg_response('Logged out'))
  res.cookies.set(__visitor_cookie_key, '', {
    httpOnly: true,
    secure  : process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path    : '/',
    maxAge  : 0,
  })
  res.cookies.delete(__oauth_state_cookie)
  return res

}
