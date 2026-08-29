import { NextRequest, NextResponse }   from 'next/server'
import * as jose                       from 'jose'
import * as models                     from '@/models'
import * as account_registry           from '@core/database/dal/account_registry'
import * as cookies                    from '@core/security/cookies'
import * as csrf_token_mint            from '@core/security/csrf_token'
import { build_session_claims }        from '@core/auth/session_claims'
import { resolve_region }              from '@core/auth/resolve_region'
import { user_discord_token_upsert }   from '@core/database/dal/user_discord_tokens'
import { decrypt_discord_token }       from '@core/security/discord_token_cipher'
import { add_guild_member,
         resolve_invite_guild_id }     from '@core/integrations/discord_guild'
import { is_account_banned }           from '@core/security/account_access'
import { mint_api_key_for }            from '@/controller/v3/developers/v3.developers_apikey.controller'
import { attribute_signup_referral }   from '@core/integrations/referrals/attribution'
import * as env                        from '@/lib/env'
import * as request_guard              from '@core/security/requestGuard'

// - shape of the signed pending-signup cookie set by the by-discord OAuth callback for a NEW user. - \\
interface pending_signup {
  purpose   : string
  return_path?: string
  discord_id: string
  username  : string
  handle    : string | null
  email     : string | null
  avatar    : string | null
  at_enc    : string
  rt_enc    : string
  expires_in: number
  scope     : string
}

/**
 * @description best-effort auto-join: resolve the configured invite → guild id, then add the user via
 *   OAuth (guilds.join). NEVER throws / never blocks sign-in. no-op when DISCORD_AUTOJOIN_INVITE is
 *   unset, the invite can't be resolved, or the access token can't be decrypted.
 * @param {string} discord_id
 * @param {string} at_enc - the ENCRYPTED access token from the pending cookie
 * @returns {Promise<void>}
 */
async function __auto_join_guild(discord_id: string, at_enc: string): Promise<void> {

  try {
    const invite = env.env.discord_autojoin_invite
    if (!invite) return
    const guild_id = await resolve_invite_guild_id(invite)
    if (!guild_id) return
    const access_token = decrypt_discord_token(at_enc)
    if (!access_token) return
    await add_guild_member(guild_id, discord_id, access_token)
  } catch (e) {
    console.log('[ - DISCORD_AUTOJOIN - ] join failed (non-blocking):', (e as Error).message)
  }

}

/**
 * @description POST /api/v3/auth/by-discord/complete — finalise a NEW Discord sign-up after the user
 *   accepts the Terms. reads the short-lived signed pending cookie set by the OAuth callback, creates the
 *   account (idempotent), persists the encrypted Discord tokens, auto-joins the configured guild
 *   (best-effort), and mints the session. token-authed by the pending cookie (httpOnly + explicit
 *   SameSite=Lax → withheld on cross-site POST navigations). even if it were sent, the action is
 *   self-affecting: it finalises the SUBMITTER's OWN pending Discord identity and the session cookies go
 *   to whoever POSTs — there is no third-party victim, so no separate CSRF token is required.
 * @param {NextRequest} req
 * @returns {NextResponse} 200 { redirect } | 400 | 403
 */
export async function handle_auth_by_discord_complete(req: NextRequest): Promise<NextResponse> {

  const pending = req.cookies.get('__atmc__dc_signup__')?.value
  if (!pending) {
    return NextResponse.json(models.err_response('No pending Discord sign-up — please start again', 'NO_PENDING'), { status: 400 })
  }

  // - verify the pending cookie with the DEDICATED secret. expired / forged / tampered → reject. - \\
  let claims: pending_signup
  try {
    const secret      = new TextEncoder().encode(env.req_secret_strict('SIGNUP_TOKEN_SECRET', 'dev-signup-secret-change-me-in-production-0000000000000000'))
    const { payload } = await jose.jwtVerify(pending, secret, { algorithms: ['HS256'] })
    if ((payload as Record<string, unknown>).purpose !== 'discord_signup') throw new Error('bad purpose')
    claims = payload as unknown as pending_signup
  } catch {
    const bad = NextResponse.json(models.err_response('Your sign-up session expired — continue with Discord again', 'PENDING_INVALID'), { status: 400 })
    bad.cookies.delete('__atmc__dc_signup__')
    return bad
  }

  // - idempotent: a re-submit / race may have already created the account. only a FRESH creation      - \\
  // - triggers referral attribution below (never re-attribute an existing account).                   - \\
  let account      = await account_registry.registry_by_discord(claims.discord_id).catch(() => null)
  let just_created = false
  if (!account) {
    await account_registry.registry_create({
      discord_id   : claims.discord_id,
      email        : claims.email,
      username     : claims.username,
      handle       : claims.handle,
      avatar       : claims.avatar,
      server_region: resolve_region(req),
    }).catch((e) => { console.log('[ - DISCORD_COMPLETE - ] account create failed:', (e as Error).message) })
    account      = await account_registry.registry_by_discord(claims.discord_id).catch(() => null)
    just_created = !!account
  }

  if (!account) {
    const fail = NextResponse.json(models.err_response('Could not create your account — please try again', 'ACCOUNT_FAILED'), { status: 400 })
    fail.cookies.delete('__atmc__dc_signup__')
    return fail
  }

  if (is_account_banned(account.status)) {
    const banned = NextResponse.json(models.err_response('This account has been suspended', 'ACCOUNT_BANNED'), { status: 403 })
    banned.cookies.delete('__atmc__dc_signup__')
    return banned
  }

  // - fresh sign-up only: attribute the referral share code from the __atmc__ref cookie (set at /join). - \\
  // - grants the new-user bonus + opens a pending event; the referrer is paid once this account acts.   - \\
  if (just_created) {
    await attribute_signup_referral({
      ref_code              : req.cookies.get('__atmc__ref')?.value ?? null,
      new_account_id        : account.uuid,
      new_account_discord_id: claims.discord_id,
      trusted_ip            : request_guard.get_client_ip(req),
    })
  }

  // - persist the encrypted Discord tokens (already encrypted in the cookie — store as-is). - \\
  try {
    await user_discord_token_upsert(account.uuid, {
      access_token_enc : claims.at_enc,
      refresh_token_enc: claims.rt_enc,
      expires_at       : new Date(Date.now() + (claims.expires_in ?? 0) * 1000).toISOString(),
      scope            : claims.scope ?? '',
    })
  } catch (e) {
    console.log('[ - DISCORD_COMPLETE - ] token persist failed (non-blocking):', (e as Error).message)
  }

  // - auto-join the configured server (best-effort — never blocks sign-in). - \\
  await __auto_join_guild(claims.discord_id, claims.at_enc)

  // - mint the session — mirrors the by-discord existing-user finalise. - \\
  const jwt_payload = build_session_claims({
    sub              : account.uuid,
    discord_id       : claims.discord_id,
    username         : claims.username,
    handle           : claims.handle,
    email            : claims.email,
    avatar           : claims.avatar,
    custom_avatar_url: account.custom_avatar_url ?? null,
    role             : account.plan,
    exp_unix         : account.expiry_date_unix,
    provider         : 'discord',
    has_password     : !!account.password_set,
    email_verified   : account.email_verified === true,
    cred_epoch       : account.cred_epoch ?? 0,
  })

  const [jwt_access, jwt_refresh] = await Promise.all([
    cookies.mint_access_token(jwt_payload),
    cookies.mint_refresh_token({ ...jwt_payload, token_type: 'refresh' }),
  ])
  const device_id = cookies.resolve_device_id(req)

  const redirect_path = claims.return_path === '/buy' ? '/buy' : '/dashboard'
  const res = NextResponse.json(models.ok_response({ redirect: redirect_path }), { status: 200 })
  res.cookies.delete('__atmc__dc_signup__')
  cookies.clear_referral_cookie(res)
  cookies.set_auth_cookies(res, { access_token: jwt_access, refresh_token: jwt_refresh, device_id })
  res.headers.set('X-CSRF-Token', await csrf_token_mint.mint_csrf(account.uuid))
  // - backfill accounts.api_key only — no cookie (nothing reads it) and non-blocking, same as the - \\
  // - Discord login path. keeps the response header off nginx's 4k proxy_buffer_size cliff.       - \\
  await mint_api_key_for(account.uuid).catch((e) => {
    console.log('[ - DISCORD_SIGNUP - ] api key backfill failed (non-blocking):', (e as Error).message)
  })
  return res

}
