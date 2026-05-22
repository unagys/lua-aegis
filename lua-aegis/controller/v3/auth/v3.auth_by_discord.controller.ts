import { NextRequest, NextResponse }   from 'next/server'
import * as jose                       from 'jose'
import * as cookies                    from '@core/security/cookies'
import * as csrf_token_mint             from '@core/security/csrf_token'
import * as account_registry          from '@core/database/dal/account_registry'
import { account_update }             from '@core/database/dal/accounts'
import { is_account_banned }          from '@core/security/account_access'
import { mint_api_key_for,
         set_api_key_cookies }         from '@/controller/v3/developers/v3.developers_apikey.controller'
import * as env                        from '@/lib/env'

// - discord oauth constants - \\
const __discord_client_id     = process.env.DISCORD_CLIENT_ID     ?? ''
const __discord_client_secret = process.env.DISCORD_CLIENT_SECRET ?? ''

// - short-lived oauth state cookie TTL - \\
const __oauth_state_ttl_s = 300  // - 5 min - \\

const __discord_scope    = 'identify email'
const __discord_auth_url = 'https://discord.com/api/oauth2/authorize'
const __discord_token_url = 'https://discord.com/api/oauth2/token'
const __discord_user_url  = 'https://discord.com/api/users/@me'

// - SECURITY: redirect_uri / base_url MUST come from server-controlled env, never from the      - \\
// - Host header. previously the helpers fell back to `req.headers.get('host')` when env was      - \\
// - missing — an attacker who controls the Host (no upstream Host allowlist) could inject        - \\
// - `Host: evil.example` on the OAuth init request and have Discord redirect the authorization   - \\
// - code to a domain they control (account takeover when the Discord app has a wildcard redirect  - \\
// - URI registered, or in any dev/staging env where DISCORD_REDIRECT_URI isn't set).               - \\
// - resolved once at module load — req_secret throws in production if missing.                      - \\
const __redirect_uri = env.req_secret('DISCORD_REDIRECT_URI', 'http://192.168.1.5:3000/api/v3/auth/by-discord')
const __base_url     = env.req_secret('NEXT_PUBLIC_WEB_URL',  'http://192.168.1.5:3000')

interface discord_user {
  id          : string
  username    : string
  email       : string | null
  avatar      : string | null
  global_name : string | null
}

/**
 * @description GET /api/v3/auth/by-discord
 * - without ?code → redirect to Discord OAuth consent (with CSRF-proof random state cookie)
 * - with ?code   → exchange code, verify state, mint JWT session, redirect to dashboard
 * - with ?mode=link → OAuth for account linking — signup_token set as httpOnly cookie, NOT URL param
 * @param {NextRequest} req
 * @returns {NextResponse} redirect
 */
export async function handle_auth_by_discord(req: NextRequest): Promise<NextResponse> {

  const { searchParams } = req.nextUrl
  const code             = searchParams.get('code')
  const state            = searchParams.get('state')
  const mode             = searchParams.get('mode')
  const return_path = searchParams.get('return') ?? '/dashboard'

  const __is_prod   = process.env.NODE_ENV === 'production'

  // - whitelist return_path to internal paths only — prevent open redirect.                       - \\
  // - SECURITY: strict equality check. previously used `startsWith` which let `/loginXYZ` and     - \\
  // - `/login.evil` slip through (technically same-origin but lands users on attacker-staged       - \\
  // - paths that read `__atmc__signup_ui__` or hit signup_ctx). strict match closes the path-       - \\
  // - prefix abuse and any sub-path is rejected back to '/login'.                                    - \\
  const __allowed_return_paths: ReadonlySet<string> = new Set(['/login', '/dashboard'])
  const safe_return_path = __allowed_return_paths.has(return_path) ? return_path : '/login'

  // - initiate: redirect to Discord consent screen - \\
  if (!code) {
    // - generate cryptographically random state nonce (CSRF protection) - \\
    const state_nonce = crypto.randomUUID()
    // - encode mode+return_path as the state payload, prefixed with nonce - \\
    const state_value = mode === 'link'
      ? `${state_nonce}:link:${encodeURIComponent(safe_return_path)}`
      : `${state_nonce}:login`

    const params = new URLSearchParams({
      client_id    : __discord_client_id,
      redirect_uri : __redirect_uri,
      response_type: 'code',
      scope        : __discord_scope,
      state        : state_value,
    })

    // - store nonce in short-lived httpOnly cookie for verification on callback - \\
    const init_res = NextResponse.redirect(`${__discord_auth_url}?${params.toString()}`)
    init_res.cookies.set('__atmc__oauth_state__', state_nonce, {
      httpOnly: true,
      secure  : __is_prod,
      sameSite: 'lax',
      path    : '/',
      maxAge  : __oauth_state_ttl_s,
    })
    return init_res
  }

  // - callback: exchange code for discord access token - \\

  // - verify state nonce against cookie (CSRF protection) - \\
  const stored_nonce = req.cookies.get('__atmc__oauth_state__')?.value
  if (!stored_nonce || !state) {
    const err_url = new URL('/login', __base_url)
    err_url.searchParams.set('error', 'invalid_state')
    const fail_res = NextResponse.redirect(err_url)
    fail_res.cookies.delete('__atmc__oauth_state__')
    return fail_res
  }

  // - state format: "{nonce}:{payload}" — extract nonce from prefix - \\
  const colon_idx     = state.indexOf(':')
  const state_nonce   = colon_idx === -1 ? state : state.slice(0, colon_idx)
  const state_payload = colon_idx === -1 ? '' : state.slice(colon_idx + 1)

  if (state_nonce !== stored_nonce) {
    const err_url = new URL('/login', __base_url)
    err_url.searchParams.set('error', 'invalid_state')
    const fail_res = NextResponse.redirect(err_url)
    fail_res.cookies.delete('__atmc__oauth_state__')
    return fail_res
  }

  let dc_access_token: string

  try {
    const token_res = await fetch(__discord_token_url, {
      method : 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body   : new URLSearchParams({
        client_id    : __discord_client_id,
        client_secret: __discord_client_secret,
        grant_type   : 'authorization_code',
        code,
        redirect_uri : __redirect_uri,
      }),
    })

    if (!token_res.ok) {
      const err_url = new URL('/login', __base_url)
      err_url.searchParams.set('error', 'discord_token_failed')
      return NextResponse.redirect(err_url)
    }

    const token_data = await token_res.json() as { access_token: string }
    dc_access_token  = token_data.access_token
  } catch {
    const err_url = new URL('/login', __base_url)
    err_url.searchParams.set('error', 'discord_error')
    return NextResponse.redirect(err_url)
  }

  // - fetch discord user info - \\
  let discord_user: discord_user

  try {
    const user_res = await fetch(__discord_user_url, {
      headers: { Authorization: `Bearer ${dc_access_token}` },
    })

    if (!user_res.ok) {
      const err_url = new URL('/login', __base_url)
      err_url.searchParams.set('error', 'discord_user_failed')
      return NextResponse.redirect(err_url)
    }

    discord_user = await user_res.json() as discord_user
  } catch {
    const err_url = new URL('/login', __base_url)
    err_url.searchParams.set('error', 'discord_error')
    return NextResponse.redirect(err_url)
  }

  // - link mode: generate a short-lived signup_token for the sign-up form - \\
  const is_link = state_payload.startsWith('link:')
  if (is_link) {
    const return_to = decodeURIComponent(state_payload.replace('link:', ''))
    const [link_path] = return_to.split('?')
    const link_url    = new URL(link_path ?? '/login', __base_url)
    link_url.searchParams.set('tab',              'signup')
    link_url.searchParams.set('discord_id',       discord_user.id)  // - non-sensitive: used for UI display only - \\
    link_url.searchParams.set('discord_username', discord_user.global_name ?? discord_user.username)

    // - short-lived (5 min) signed token — set as httpOnly cookie, never in URL - \\
    // - SECURITY: signup_ctx uses a DEDICATED secret, not JWT_SECRET. previously a JWT_SECRET leak  - \\
    // - (or a dev/staging share) let an attacker forge a signup_ctx for any victim's Discord id and - \\
    // - register an attacker-controlled account bound to that id (with a fresh invite code). isolating - \\
    // - the signing key contains the blast radius — a JWT_SECRET leak no longer mints signup tokens.   - \\
    const signup_secret = new TextEncoder().encode(env.req_secret_strict('SIGNUP_TOKEN_SECRET', 'dev-signup-secret-change-me-in-production-0000000000000000'))
    const signup_token  = await new jose.SignJWT({
      discord_id: discord_user.id,
      username  : discord_user.global_name ?? discord_user.username,
      handle    : discord_user.username,
      email     : discord_user.email,
      avatar    : discord_user.avatar,
      purpose   : 'signup',
    })
      .setProtectedHeader({ alg: 'HS256' })
      .setIssuedAt()
      .setExpirationTime('5m')
      .sign(signup_secret)

    const signup_res = NextResponse.redirect(link_url)
    // - clear oauth state cookie - \\
    signup_res.cookies.delete('__atmc__oauth_state__')
    // - store signup JWT in httpOnly cookie (not URL) to prevent token leakage in logs/history - \\
    signup_res.cookies.set('__atmc__signup_ctx__', signup_token, {
      httpOnly: true,
      secure  : __is_prod,
      sameSite: 'lax',
      path    : '/',
      maxAge  : 300,  // - 5 min - \\
    })
    // - store display-only discord id/username in readable cookie so reconnect survives page refresh - \\
    signup_res.cookies.set('__atmc__signup_ui__', JSON.stringify({
      id      : discord_user.id,
      username: discord_user.global_name ?? discord_user.username,
    }), {
      httpOnly: false,
      secure  : __is_prod,
      sameSite: 'lax',
      path    : '/',
      maxAge  : 300,  // - same 5 min TTL as signup context - \\
    })
    return signup_res
  }

  // - login mode: account must already exist — sub must always be a UUID, never a discord snowflake - \\
  const existing = await account_registry.registry_by_discord(discord_user.id)

  if (!existing) {
    // - no account found — redirect to signup flow so user can register first - \\
    const signup_url = new URL('/login', __base_url)
    signup_url.searchParams.set('tab',              'signup')
    signup_url.searchParams.set('discord_id',       discord_user.id)
    signup_url.searchParams.set('discord_username', discord_user.global_name ?? discord_user.username)

    const no_account_res = NextResponse.redirect(signup_url)
    no_account_res.cookies.delete('__atmc__oauth_state__')

    // - store signup context so the sign-up endpoint can verify identity - \\
    // - SECURITY: signup_ctx uses a DEDICATED secret, not JWT_SECRET. previously a JWT_SECRET leak  - \\
    // - (or a dev/staging share) let an attacker forge a signup_ctx for any victim's Discord id and - \\
    // - register an attacker-controlled account bound to that id (with a fresh invite code). isolating - \\
    // - the signing key contains the blast radius — a JWT_SECRET leak no longer mints signup tokens.   - \\
    const signup_secret = new TextEncoder().encode(env.req_secret_strict('SIGNUP_TOKEN_SECRET', 'dev-signup-secret-change-me-in-production-0000000000000000'))
    const signup_token  = await new jose.SignJWT({
      purpose   : 'signup',
      discord_id: discord_user.id,
      username  : discord_user.global_name ?? discord_user.username,
      handle    : discord_user.username,
      email     : discord_user.email ?? null,
      avatar    : discord_user.avatar ?? null,
    })
      .setProtectedHeader({ alg: 'HS256' })
      .setIssuedAt()
      .setExpirationTime('5m')
      .sign(signup_secret)

    no_account_res.cookies.set('__atmc__signup_ctx__', signup_token, {
      httpOnly: true,
      secure  : __is_prod,
      sameSite: 'lax',
      path    : '/',
      maxAge  : 300,
    })
    no_account_res.cookies.set('__atmc__signup_ui__', JSON.stringify({
      id      : discord_user.id,
      username: discord_user.global_name ?? discord_user.username,
    }), {
      httpOnly: false,
      secure  : __is_prod,
      sameSite: 'lax',
      path    : '/',
      maxAge  : 300,
    })
    return no_account_res
  }

  // - banned accounts can't log in — bounce back to /login with a clear reason. - \\
  if (is_account_banned(existing.status)) {
    const banned_url = new URL('/login', __base_url)
    banned_url.searchParams.set('error', 'account_banned')
    const banned_res = NextResponse.redirect(banned_url)
    banned_res.cookies.delete('__atmc__oauth_state__')
    return banned_res
  }

  // - sync latest discord identity fields to db on every login - \\
  await account_update(existing.uuid, {
    username: discord_user.global_name ?? discord_user.username,
    avatar  : discord_user.avatar,
    email   : discord_user.email,
  }).catch(() => {})

  const jwt_payload = {
    sub       : existing.uuid,
    discord_id: discord_user.id,
    username  : discord_user.global_name ?? discord_user.username,
    handle    : discord_user.username,
    email     : discord_user.email,
    avatar    : discord_user.avatar,
    role      : existing.plan,
    // - plan-expiry timestamp for the middleware read-only gate (see sign-in controller). - \\
    exp_unix  : existing.expiry_date_unix,
    provider  : 'discord',
  }

  const [jwt_access, jwt_refresh] = await Promise.all([
    cookies.mint_access_token(jwt_payload),
    cookies.mint_refresh_token({ ...jwt_payload, token_type: 'refresh' }),
  ])

  const device_id  = cookies.resolve_device_id(req)

  const res = NextResponse.redirect(new URL('/dashboard', __base_url))
  // - clear oauth state cookie - \\
  res.cookies.delete('__atmc__oauth_state__')
  cookies.set_auth_cookies(res, { access_token: jwt_access, refresh_token: jwt_refresh, device_id })
  // - mint header-based CSRF on the redirect response. dashboard JS reads X-CSRF-Token from the     - \\
  // - response after the browser follows the 302 (next response will include it via /auth/me on      - \\
  // - mount). storing in memory + sending via x-csrf-token req header is what the new gate validates. - \\
  res.headers.set('X-CSRF-Token', await csrf_token_mint.mint_csrf(existing.uuid))
  // - api key cookies — auto-mint if missing (legacy users), refresh on every login - \\
  const api_key_record = await mint_api_key_for(existing.uuid)
  set_api_key_cookies(res, api_key_record)
  return res

}
