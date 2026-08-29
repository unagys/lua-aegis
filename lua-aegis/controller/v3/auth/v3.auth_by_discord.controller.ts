import { NextRequest, NextResponse }   from 'next/server'
import * as jose                       from 'jose'
import * as cookies                    from '@core/security/cookies'
import * as csrf_token_mint             from '@core/security/csrf_token'
import * as account_registry          from '@core/database/dal/account_registry'
import { account_update }             from '@core/database/dal/accounts'
import { build_session_claims }       from '@core/auth/session_claims'
import { is_account_banned }          from '@core/security/account_access'
import { mint_api_key_for }            from '@/controller/v3/developers/v3.developers_apikey.controller'
import { user_discord_token_get,
         user_discord_token_upsert }   from '@core/database/dal/user_discord_tokens'
import { encrypt_discord_token }       from '@core/security/discord_token_cipher'
import * as discord_oauth              from '@core/integrations/discord_oauth'
import { invite_config_by_token }      from '@core/database/dal/invite_configs'
import { discord_avatar_url }          from '@/lib/discord_avatar'
import { invite_jwt_secret,
         __invite_visitor_cookie }     from '@/controller/v3/invites/_invite_common'
import * as env                        from '@/lib/env'

// - discord oauth constants - \\
const __discord_client_id     = process.env.DISCORD_CLIENT_ID     ?? ''
const __discord_client_secret = process.env.DISCORD_CLIENT_SECRET ?? ''

// - short-lived oauth state cookie TTL - \\
const __oauth_state_ttl_s = 300  // - 5 min - \\

// - scope `guilds` is required for the /integrations/discord page to enumerate the user's servers - \\
// - via GET https://discord.com/api/users/@me/guilds. existing sessions without this scope will be   - \\
// - prompted to re-sign-in (see regrant_required flag returned from /api/v3/integrations/discord/bots). - \\
const __discord_scope               = 'identify email guilds guilds.join'
const __discord_invite_scope        = 'identify'
const __discord_auth_url            = 'https://discord.com/api/oauth2/authorize'
const __discord_token_url           = 'https://discord.com/api/oauth2/token'
const __discord_user_url            = 'https://discord.com/api/users/@me'
const __invite_visitor_cookie_ttl_s = 24 * 60 * 60

// - SECURITY: redirect_uri / base_url MUST come from the config-pinned env helpers in @/lib/env, - \\
// - never from req.headers.host. host-header poisoning → Discord redirects the auth code to a    - \\
// - domain the attacker controls (account takeover when the Discord app has wildcard redirects).  - \\
// - PR-2 4-subdomain split: dashboard OAuth init + callback BOTH live on api.luaegis.net (single   - \\
// - host → __atmc__oauth_state__ cookie readable across the round-trip). only the FINAL redirect    - \\
// - lands on luaegis.net (dashboard). same pattern as v3.rewards_oauth.controller.ts:50-71 which     - \\
// - derives from ads_url. raw DISCORD_REDIRECT_URI / NEXT_PUBLIC_WEB_URL env reads were retired —     - \\
// - if those drifted from api_url / app_url, callbacks 404'd on the wrong host.                       - \\
const __redirect_uri = `${env.env.api_url.replace(/\/+$/, '')}/api/v3/auth/by-discord`
const __base_url     = env.env.app_url.replace(/\/+$/, '')

function __invite_cookie_domain(): string | undefined {

  if (process.env.NODE_ENV !== 'production') return undefined
  const override = (process.env.NEXT_PUBLIC_COOKIE_DOMAIN ?? '').trim()
  return override || '.luaegis.net'

}

function __invite_token_from_state_payload(state_payload: string): string | null {

  if (!state_payload.startsWith('invite:')) return null
  const token = state_payload.slice('invite:'.length)
  return /^[a-f0-9]{32}$/.test(token) ? token : null

}

function __invite_oauth_failure(slug?: string): NextResponse {

  const url = new URL(slug ? `/invite/${encodeURIComponent(slug)}` : '/', __base_url)
  if (slug) url.searchParams.set('oauth_error', '1')
  const res = NextResponse.redirect(url)
  res.cookies.delete('__atmc__oauth_state__')
  return res

}

interface discord_user {
  id          : string
  username    : string
  email      ?: string | null
  // - Discord's own "is this email verified" flag (present when the `email` scope is granted). an     - \\
  // - unverified email is an UNPROVEN ownership claim — a user can change their Discord email to any   - \\
  // - address and OAuth returns it with verified=false. we must NOT store such an email as the         - \\
  // - account's login identity, so it's gated on this flag everywhere below.                            - \\
  verified   ?: boolean | null
  avatar      : string | null
  global_name : string | null
}

interface discord_connect_args {
  discord_user        : discord_user
  dc_access_token     : string
  dc_refresh_token    : string
  dc_expires_in       : number
  dc_scope            : string
  state_payload       : string
  allowed_return_paths: ReadonlySet<string>
  base_url            : string
}

/**
 * @description finalise a "connect Discord to the CURRENT account" OAuth round-trip. unlike the login
 *   branch — which resolves the account BY discord_id and may switch into / create a different account —
 *   connect links the Discord identity + OAuth token to the already-signed-in session account. this is
 *   what lets an email/password account (discord_id=null, no token row) grant guild access on
 *   /integrations/discord instead of being bounced into a separate Discord-keyed account (which left the
 *   original account permanently stuck on the "Sign in again" regrant banner).
 * @param {NextRequest}          req
 * @param {discord_connect_args} args
 * @returns {Promise<NextResponse>} redirect to the validated return path (?connected=discord on success,
 *   ?connect_error=<code> on a recoverable failure).
 */
async function __finalise_discord_connect(req: NextRequest, args: discord_connect_args): Promise<NextResponse> {

  // - return path from the state payload (connect:<encoded_path>), validated against the same allowlist - \\
  // - as initiate. defaults to /integrations/discord — the only connect entry point today.              - \\
  let return_path = '/integrations/discord'
  const __encoded = args.state_payload.slice('connect:'.length)
  if (__encoded.length > 0) {
    try {
      const __decoded = decodeURIComponent(__encoded)
      if (args.allowed_return_paths.has(__decoded)) return_path = __decoded
    } catch { /* malformed → keep default */ }
  }

  const __fail = (code: string): NextResponse => {
    const u = new URL(return_path, args.base_url)
    u.searchParams.set('connect_error', code)
    const r = NextResponse.redirect(u)
    r.cookies.delete('__atmc__oauth_state__')
    return r
  }

  // - require an active session — connect links to the CURRENT account, so we must know who that is. - \\
  const sess = req.cookies.get('__atmc__sess__')?.value
  if (!sess) return __fail('no_session')

  let account_id  : string
  let orig_provider = 'email'
  try {
    const secret      = new TextEncoder().encode(env.req_secret('JWT_SECRET', 'dev-secret-change-me'))
    const { payload } = await jose.jwtVerify(sess, secret, { algorithms: ['HS256'] })
    if (typeof payload.sub !== 'string') throw new Error('no sub')
    account_id    = payload.sub
    orig_provider = typeof payload.provider === 'string' ? payload.provider : 'email'
  } catch {
    return __fail('no_session')
  }

  const account = await account_registry.registry_by_uuid(account_id).catch(() => undefined)
  if (!account) return __fail('no_session')

  // - conflict guard 1: this Discord identity is already linked to a DIFFERENT account. accounts. - \\
  // - discord_id is UNIQUE, so a link would 500 on the constraint — reject cleanly instead.       - \\
  const owner = await account_registry.registry_by_discord(args.discord_user.id).catch(() => undefined)
  if (owner && owner.uuid !== account_id) return __fail('discord_taken')

  // - conflict guard 2: the current account already wears a DIFFERENT Discord. don't silently swap - \\
  // - the linked identity — the user disconnects first.                                            - \\
  if (account.discord_id && account.discord_id !== args.discord_user.id) return __fail('already_linked')

  // - link: set discord_id (+ backfill handle/avatar) on the CURRENT account when not yet linked.   - \\
  // - username stays as the user picked it; only fill from Discord when the account has none.        - \\
  if (!account.discord_id) {
    await account_update(account_id, {
      discord_id: args.discord_user.id,
      handle    : args.discord_user.username,
      avatar    : args.discord_user.avatar,
      ...(account.username ? {} : { username: args.discord_user.global_name ?? args.discord_user.username }),
    }).catch((e) => { console.log('[ - DISCORD_CONNECT - ] link account_update failed:', (e as Error).message) })
  }

  // - persist the encrypted OAuth tokens under the CURRENT account so the bots page can enumerate    - \\
  // - guilds. this is the row whose absence was driving the permanent regrant banner.                - \\
  try {
    await user_discord_token_upsert(account_id, {
      access_token_enc : encrypt_discord_token(args.dc_access_token),
      refresh_token_enc: encrypt_discord_token(args.dc_refresh_token),
      expires_at       : new Date(Date.now() + args.dc_expires_in * 1000).toISOString(),
      scope            : args.dc_scope,
    })
  } catch (e) {
    console.log('[ - DISCORD_CONNECT - ] token persist failed:', (e as Error).message)
    return __fail('token_failed')
  }

  // - re-mint the session so the JWT carries the freshly-linked discord_id (avatar + `secured`). the  - \\
  // - bots endpoint keys off account_id (not the JWT discord_id), so this isn't load-bearing for the  - \\
  // - guild list — it just keeps /auth/me + the avatar consistent on the next request. provider is    - \\
  // - preserved (an email account that links Discord still signed in via email).                       - \\
  const jwt_payload = build_session_claims({
    sub              : account.uuid,
    discord_id       : args.discord_user.id,
    username         : account.username || (args.discord_user.global_name ?? args.discord_user.username),
    handle           : args.discord_user.username,
    email            : account.email,
    avatar           : args.discord_user.avatar,
    custom_avatar_url: account.custom_avatar_url ?? null,
    role             : account.plan,
    exp_unix         : account.expiry_date_unix,
    provider         : orig_provider,
    has_password     : !!account.password_set,
    email_verified   : account.email_verified === true,
    cred_epoch       : account.cred_epoch ?? 0,
  })

  const [jwt_access, jwt_refresh] = await Promise.all([
    cookies.mint_access_token(jwt_payload),
    cookies.mint_refresh_token({ ...jwt_payload, token_type: 'refresh' }),
  ])
  const device_id = cookies.resolve_device_id(req)

  const ok_url = new URL(return_path, args.base_url)
  ok_url.searchParams.set('connected', 'discord')
  const res = NextResponse.redirect(ok_url)
  res.cookies.delete('__atmc__oauth_state__')
  cookies.set_auth_cookies(res, { access_token: jwt_access, refresh_token: jwt_refresh, device_id })
  res.headers.set('X-CSRF-Token', await csrf_token_mint.mint_csrf(account.uuid))
  return res

}

/**
 * @description GET /api/v3/auth/by-discord
 * - without ?code → redirect to Discord OAuth consent (with CSRF-proof random state cookie)
 * - with ?code   → exchange code, verify state, mint JWT session, redirect to dashboard
 * - with ?mode=link → OAuth for account linking — signup_token set as httpOnly cookie, NOT URL param
 * - with ?mode=invite → identify an Invite Rewards visitor without touching dashboard accounts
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
  const __allowed_return_paths: ReadonlySet<string> = new Set([
    '/login',
    '/dashboard',
    '/buy',                                  // - return to checkout after Discord sign-in - \\
    '/integrations/discord',                 // - regrant flow returns here after Discord consent - \\
    '/settings/profile',                     // - email-not-loaded fallback link on the profile page - \\
  ])
  const safe_return_path = __allowed_return_paths.has(return_path) ? return_path : '/dashboard'

  // - force_consent=1 is a HARD override that always forces prompt=consent. used as the auto-escalation - \\
  // - target when Discord returns ?error=consent_required (silent re-auth failed). normal regrant clicks - \\
  // - from /integrations/discord don't pass it — the server figures out the right prompt from the          - \\
  // - existing token row's scope below.                                                                      - \\
  const force_consent_hint = searchParams.get('force_consent') === '1'

  // - Discord OAuth error response (no code, ?error= present). most common: prompt=none + user revoked  - \\
  // - the app at Discord → 'consent_required' / 'interaction_required'. auto-escalate to prompt=consent  - \\
  // - by re-initiating with force_consent=1 — that bypasses the "user has 'guilds' scope → prompt=none"   - \\
  // - branch and forces the visible authorize screen so the user can re-grant. mode + return are          - \\
  // - recovered from the state payload (Discord echoes it back unchanged) so the retry preserves the      - \\
  // - original destination. other Discord errors surface back to /login with the error code.              - \\
  const oauth_error = searchParams.get('error')
  if (oauth_error && !code) {
    const invite_state = searchParams.get('state') ?? ''
    const invite_colon = invite_state.indexOf(':')
    if (invite_colon > 0) {
      const invite_nonce = invite_state.slice(0, invite_colon)
      const invite_token = __invite_token_from_state_payload(invite_state.slice(invite_colon + 1))
      const cookie_nonce = req.cookies.get('__atmc__oauth_state__')?.value
      if (invite_token) {
        if (!cookie_nonce || cookie_nonce !== invite_nonce) return __invite_oauth_failure()
        const cfg = await invite_config_by_token(invite_token).catch(() => null)
        return __invite_oauth_failure(cfg?.enabled ? cfg.slug : undefined)
      }
    }
    if (oauth_error === 'consent_required' || oauth_error === 'interaction_required') {
      let __retry_mode  : string | null = null
      let __retry_return: string        = '/dashboard'
      const __state_raw = searchParams.get('state')
      if (__state_raw) {
        const __first = __state_raw.indexOf(':')
        if (__first > 0) {
          const __payload = __state_raw.slice(__first + 1)
          const __second  = __payload.indexOf(':')
          if (__second > 0) {
            const __m = __payload.slice(0, __second)
            if (__m === 'link' || __m === 'login' || __m === 'connect') __retry_mode = __m
            try {
              const __decoded = decodeURIComponent(__payload.slice(__second + 1))
              if (__allowed_return_paths.has(__decoded)) __retry_return = __decoded
            } catch { /* malformed — keep default */ }
          }
        }
      }
      const __retry = new URL(`${env.env.api_url.replace(/\/+$/, '')}/api/v3/auth/by-discord`)
      if (__retry_mode) __retry.searchParams.set('mode', __retry_mode)
      __retry.searchParams.set('return',        __retry_return)
      __retry.searchParams.set('force_consent', '1')
      const retry_res = NextResponse.redirect(__retry)
      retry_res.cookies.delete('__atmc__oauth_state__')
      return retry_res
    }
    const err_url = new URL('/login', __base_url)
    err_url.searchParams.set('error', oauth_error)
    const fail_res = NextResponse.redirect(err_url)
    fail_res.cookies.delete('__atmc__oauth_state__')
    return fail_res
  }

  // - initiate: redirect to Discord consent screen - \\
  if (!code) {

    // - invite mode reuses this exact registered callback but requests only the identity needed by - \\
    // - Invite Rewards. validating the opaque token here prevents the public auth endpoint from       - \\
    // - becoming a generic Discord OAuth launcher.                                                     - \\
    if (mode === 'invite') {
      const invite_token = searchParams.get('token') ?? ''
      if (!/^[a-f0-9]{32}$/.test(invite_token)) return __invite_oauth_failure()

      const cfg = await invite_config_by_token(invite_token).catch(() => null)
      if (!cfg?.enabled) return __invite_oauth_failure()
      if (!__discord_client_id) return __invite_oauth_failure(cfg.slug)

      const state_nonce = crypto.randomUUID()
      const state_value = `${state_nonce}:invite:${cfg.slug_token}`
      const params      = new URLSearchParams({
        client_id    : __discord_client_id,
        redirect_uri : __redirect_uri,
        response_type: 'code',
        scope        : __discord_invite_scope,
        state        : state_value,
      })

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

    // - decide prompt automatically. priority:                                                            - \\
    // -   1. force_consent=1 in query → prompt=consent (hard override, used for auto-escalation)           - \\
    // -   2. existing token row already has 'guilds' scope → prompt=none (silent re-auth works)            - \\
    // -   3. existing row but old scope (no 'guilds') → prompt=consent (force re-grant for new scope)      - \\
    // -   4. otherwise (no JWT / no row) → prompt=none (matches the historic /login default)               - \\
    let __prompt_value: 'none' | 'consent' = 'none'
    if (force_consent_hint) {
      __prompt_value = 'consent'
    } else {
      let __has_guilds_token = false
      const __sess = req.cookies.get('__atmc__sess__')?.value
      if (__sess) {
        try {
          const __secret = new TextEncoder().encode(env.req_secret('JWT_SECRET', 'dev-secret-change-me'))
          const { payload } = await jose.jwtVerify(__sess, __secret, { algorithms: ['HS256'] })
          const __account_id = typeof payload.sub === 'string' ? payload.sub : null
          if (__account_id) {
            const __row = await user_discord_token_get(__account_id).catch(() => null)
            if (__row && /\bguilds\b/.test(__row.scope)) __has_guilds_token = true
            else if (__row)                              __prompt_value = 'consent'  // - row exists, old scope → force re-grant - \\
          }
        } catch { /* invalid JWT — leave __prompt_value at the default 'none' */ }
      }
      // - connect mode with no guilds-scoped token yet → force consent so Discord returns the full     - \\
      // - requested scope (incl. guilds) on the first authorize, instead of a prompt=none →             - \\
      // - consent_required escalation hop on a brand-new link.                                          - \\
      if (mode === 'connect' && !__has_guilds_token) __prompt_value = 'consent'
    }

    // - generate cryptographically random state nonce (CSRF protection) - \\
    const state_nonce = crypto.randomUUID()
    // - encode mode+return_path as the state payload, prefixed with nonce. login mode now ALSO  - \\
    // - encodes return_path (previously hardcoded `/dashboard`) so the regrant flow lands back  - \\
    // - on /integrations/discord. connect mode links Discord to the CURRENT account (see          - \\
    // - __finalise_discord_connect) rather than logging in by discord_id.                          - \\
    const __mode_tag  = mode === 'link' ? 'link' : mode === 'connect' ? 'connect' : 'login'
    const state_value = `${state_nonce}:${__mode_tag}:${encodeURIComponent(safe_return_path)}`

    const params = new URLSearchParams({
      client_id    : __discord_client_id,
      redirect_uri : __redirect_uri,
      response_type: 'code',
      scope        : __discord_scope,
      state        : state_value,
      prompt       : __prompt_value,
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

  const invite_token  = __invite_token_from_state_payload(state_payload)
  const invite_config = invite_token
    ? await invite_config_by_token(invite_token).catch(() => null)
    : null
  if (state_payload.startsWith('invite:') && !invite_config?.enabled) return __invite_oauth_failure()
  if (invite_config && (!__discord_client_id || !__discord_client_secret)) {
    return __invite_oauth_failure(invite_config.slug)
  }

  const __oauth_failure_after_state = (error: string): NextResponse => {
    if (invite_config) return __invite_oauth_failure(invite_config.slug)
    const err_url = new URL('/login', __base_url)
    err_url.searchParams.set('error', error)
    const fail_res = NextResponse.redirect(err_url)
    fail_res.cookies.delete('__atmc__oauth_state__')
    return fail_res
  }

  let dc_access_token : string
  let dc_refresh_token: string
  let dc_expires_in   : number
  let dc_scope        : string

  try {
    const token_res = await discord_oauth.fetch_discord_oauth(__discord_token_url, {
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
      return __oauth_failure_after_state('discord_token_failed')
    }

    const token_data = await token_res.json() as {
      access_token : string
      refresh_token: string
      expires_in   : number
      scope        : string
    }
    dc_access_token  = token_data.access_token
    dc_refresh_token = token_data.refresh_token
    dc_expires_in    = token_data.expires_in
    dc_scope         = token_data.scope
  } catch {
    return __oauth_failure_after_state('discord_error')
  }

  // - fetch discord user info - \\
  let discord_user: discord_user

  try {
    const user_res = await discord_oauth.fetch_discord_oauth(__discord_user_url, {
      headers: { Authorization: `Bearer ${dc_access_token}` },
    })

    if (!user_res.ok) {
      return __oauth_failure_after_state('discord_user_failed')
    }

    discord_user = await user_res.json() as discord_user
  } catch {
    return __oauth_failure_after_state('discord_error')
  }

  // - invite mode terminates here, before any dashboard account lookup, linking, token persistence, - \\
  // - or session minting. the shared parent-domain visitor cookie is the only durable output.         - \\
  if (invite_config) {
    if (!/^\d{17,20}$/.test(discord_user.id) || !discord_user.username) {
      return __invite_oauth_failure(invite_config.slug)
    }

    const visitor_token = await new jose.SignJWT({
      discord_id: discord_user.id,
      username  : discord_user.global_name ?? discord_user.username,
      avatar    : discord_avatar_url(discord_user.id, discord_user.avatar),
      purpose   : 'visitor_oauth',
    })
      .setProtectedHeader({ alg: 'HS256' })
      .setIssuedAt()
      .setExpirationTime(`${__invite_visitor_cookie_ttl_s}s`)
      .sign(invite_jwt_secret())

    const invite_res = NextResponse.redirect(new URL(`/invite/${encodeURIComponent(invite_config.slug)}`, __base_url))
    invite_res.cookies.set(__invite_visitor_cookie, visitor_token, {
      httpOnly: true,
      secure  : __is_prod,
      sameSite: 'lax',
      path    : '/',
      domain  : __invite_cookie_domain(),
      maxAge  : __invite_visitor_cookie_ttl_s,
    })
    invite_res.cookies.delete('__atmc__oauth_state__')
    return invite_res
  }

  // - SECURITY: only TRUST the Discord email when Discord says it's verified. an unverified email is an - \\
  // - unproven claim (a user can set their Discord email to a victim's address) — treating it as the    - \\
  // - account's login identity would let an attacker squat / lock out that email. fail closed: missing  - \\
  // - flag → null. used for every place the Discord email becomes (or backfills) account.email.         - \\
  const dc_email = discord_user.verified === true ? (discord_user.email ?? null) : null

  // - connect mode: link this Discord identity + token to the CURRENT signed-in account (NOT a login - \\
  // - by discord_id). handled before the link/login branches so an already-authenticated user never   - \\
  // - gets switched into a different Discord-keyed account.                                            - \\
  if (state_payload.startsWith('connect:')) {
    return await __finalise_discord_connect(req, {
      discord_user,
      dc_access_token,
      dc_refresh_token,
      dc_expires_in,
      dc_scope,
      state_payload,
      allowed_return_paths: __allowed_return_paths,
      base_url            : __base_url,
    })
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
      email     : dc_email,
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

  // - login mode: look up the account by Discord id. - \\
  const existing = await account_registry.registry_by_discord(discord_user.id)

  if (!existing) {
    // - NEW Discord sign-up: do NOT create the account or mint a session yet — the user must accept the - \\
    // - Terms first. stash the OAuth result in a short-lived signed cookie (access/refresh tokens       - \\
    // - ENCRYPTED, so the readable JWT payload never carries a usable token) and bounce to the ToS gate. - \\
    // - /by-discord/complete finalises (create account + auto-join guild + mint session) on "I agree".   - \\
    // - no session here = the ToS gate can't be skipped. signed with the DEDICATED SIGNUP_TOKEN_SECRET   - \\
    // - (isolated from JWT_SECRET) so a JWT_SECRET leak can't forge a pending signup.                     - \\
    const pending_secret = new TextEncoder().encode(env.req_secret_strict('SIGNUP_TOKEN_SECRET', 'dev-signup-secret-change-me-in-production-0000000000000000'))
    const pending_token  = await new jose.SignJWT({
      purpose   : 'discord_signup',
      return_path: safe_return_path,
      discord_id: discord_user.id,
      username  : discord_user.global_name ?? discord_user.username,
      handle    : discord_user.username,
      email     : dc_email,
      avatar    : discord_user.avatar ?? null,
      at_enc    : encrypt_discord_token(dc_access_token),
      rt_enc    : encrypt_discord_token(dc_refresh_token),
      expires_in: dc_expires_in,
      scope     : dc_scope,
    })
      .setProtectedHeader({ alg: 'HS256' })
      .setIssuedAt()
      .setExpirationTime('10m')
      .sign(pending_secret)

    const tos_url = new URL('/login', __base_url)
    tos_url.searchParams.set('discord_tos', '1')
    const tos_res = NextResponse.redirect(tos_url)
    tos_res.cookies.delete('__atmc__oauth_state__')
    tos_res.cookies.set('__atmc__dc_signup__', pending_token, {
      httpOnly: true,
      secure  : __is_prod,
      sameSite: 'lax',
      path    : '/',
      maxAge  : 600,  // - 10 min - \\
    })
    return tos_res
  }

  // - banned accounts can't log in — bounce back to /login with a clear reason. - \\
  if (is_account_banned(existing.status)) {
    const banned_url = new URL('/login', __base_url)
    banned_url.searchParams.set('error', 'account_banned')
    const banned_res = NextResponse.redirect(banned_url)
    banned_res.cookies.delete('__atmc__oauth_state__')
    return banned_res
  }

  // - sync latest discord identity fields to db on every login. SECURITY (migration 108): the email is - \\
  // - a user-owned login credential, so only fill it from Discord when (a) the account has NO email at  - \\
  // - all yet and (b) Discord vouches the email is verified (dc_email). this never overwrites a user's  - \\
  // - own (verified OR pending-unverified) email, and never writes an unproven Discord email as the     - \\
  // - login identity.                                                                                    - \\
  await account_update(existing.uuid, {
    username: discord_user.global_name ?? discord_user.username,
    handle  : discord_user.username,
    avatar  : discord_user.avatar,
    ...(!existing.email && dc_email ? { email: dc_email } : {}),
  }).catch(() => {})

  // - persist encrypted Discord OAuth tokens for later guild enumeration. encryption or upsert - \\
  // - failures do not block sign-in; the integrations page treats a missing token as regrant-needed. - \\
  try {
    const __expires_at = new Date(Date.now() + dc_expires_in * 1000).toISOString()
    await user_discord_token_upsert(existing.uuid, {
      access_token_enc : encrypt_discord_token(dc_access_token),
      refresh_token_enc: encrypt_discord_token(dc_refresh_token),
      expires_at       : __expires_at,
      scope            : dc_scope,
    })
  } catch (e) {
    console.log('[ - DISCORD_OAUTH - ] token persist failed (non-blocking):', (e as Error).message)
  }

  // - migration 108: secured = has password AND verified email (computed in build_session_claims). a   - \\
  // - legacy Discord account is NOT secured, so the read-only softener routes it through               - \\
  // - /onboarding/secure to set a password. cred_epoch rides along for the /auth/me invalidation check. - \\
  const jwt_payload = build_session_claims({
    sub              : existing.uuid,
    discord_id       : discord_user.id,
    username         : discord_user.global_name ?? discord_user.username,
    handle           : discord_user.username,
    email            : existing.email ?? dc_email,
    avatar           : discord_user.avatar,
    custom_avatar_url: existing.custom_avatar_url ?? null,
    role             : existing.plan,
    exp_unix         : existing.expiry_date_unix,
    provider         : 'discord',
    has_password     : !!existing.password_set,
    email_verified   : existing.email_verified === true,
    cred_epoch       : existing.cred_epoch ?? 0,
  })

  const [jwt_access, jwt_refresh] = await Promise.all([
    cookies.mint_access_token(jwt_payload),
    cookies.mint_refresh_token({ ...jwt_payload, token_type: 'refresh' }),
  ])

  const device_id  = cookies.resolve_device_id(req)

  // - parse return_path from state payload (format: "login:<encoded_path>"). validates against the - \\
  // - same allowlist as the initiate step to prevent open-redirect via state tampering. backward    - \\
  // - compatible: old states without encoded path (just "login") fall through to /dashboard.        - \\
  let login_return_path = '/dashboard'
  if (state_payload.startsWith('login:')) {
    const __encoded = state_payload.slice('login:'.length)
    if (__encoded.length > 0) {
      try {
        const __decoded = decodeURIComponent(__encoded)
        if (__allowed_return_paths.has(__decoded)) login_return_path = __decoded
      } catch { /* malformed → fall back to /dashboard */ }
    }
  }

  const res = NextResponse.redirect(new URL(login_return_path, __base_url))
  // - clear oauth state cookie - \\
  res.cookies.delete('__atmc__oauth_state__')
  cookies.set_auth_cookies(res, { access_token: jwt_access, refresh_token: jwt_refresh, device_id })
  // - mint header-based CSRF on the redirect response. dashboard JS reads X-CSRF-Token from the     - \\
  // - response after the browser follows the 302 (next response will include it via /auth/me on      - \\
  // - mount). storing in memory + sending via x-csrf-token req header is what the new gate validates. - \\
  res.headers.set('X-CSRF-Token', await csrf_token_mint.mint_csrf(existing.uuid))
  // - lazily backfill accounts.api_key for legacy users. the raw key is deliberately NOT set as a     - \\
  // - cookie: nothing reads it (settings fetches GET /api/v3/developers/apikey), so it was ~205 bytes  - \\
  // - of dead response header — on a redirect already straddling nginx's 4k proxy_buffer_size — plus   - \\
  // - an account-wide bearer credential parked in the browser for no reason.                            - \\
  // - non-blocking: mint_api_key_for THROWS on a missing row / db hiccup, and an api-key backfill must  - \\
  // - never 500 an otherwise-valid login (every other db call on this path is .catch()-guarded).        - \\
  await mint_api_key_for(existing.uuid).catch((e) => {
    console.log('[ - DISCORD_OAUTH - ] api key backfill failed (non-blocking):', (e as Error).message)
  })
  return res

}
