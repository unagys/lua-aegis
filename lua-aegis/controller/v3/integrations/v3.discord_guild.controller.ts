import { NextRequest, NextResponse }          from 'next/server'
import * as jose                              from 'jose'
import { discord_guild_icon_url }             from '@/lib/discord_avatar'
import * as rate_limit                        from '@core/security/rateLimit'
import * as middleware                        from '@core/security/requestGuard'
import * as models                            from '@/models'
import * as env                               from '@/lib/env'
import { __rl_api_public }                    from '@/lib/constants'
import { bot_guild_config_get,
         bot_guild_config_upsert,
         bot_guild_config_clear_key }         from '@core/database/dal/bot_guild_configs'
import { bot_guild_panels_for_guild }         from '@core/database/dal/bot_guild_panels'
import { fetch_guild_channels,
         fetch_guild_roles,
         fetch_guild_info,
         fetch_bot_member,
         fetch_bot_user,
         fetch_bot_application }             from '@core/integrations/discord_guild'

// - dashboard-facing per-guild Manage endpoints. all gated by session cookie + ownership check       - \\
// - (current account must own the binding in bot_guild_configs). bot-bearer NEVER reaches here       - \\
// - because routes ga match __bot_route_patterns.                                                    - \\

// !!! AUTH HELPER (session-only) !!! \\

type __session =
  | { ok: true;  account_id: string }
  | { ok: false; res: NextResponse }

async function __auth_session(req: NextRequest, hdrs: Record<string, string>): Promise<__session> {
  const token = req.cookies.get('__atmc__sess__')?.value
  if (!token) {
    return { ok: false, res: NextResponse.json(models.err_response('Unauthorized', 'UNAUTHORIZED'), { status: 401, headers: hdrs }) }
  }
  try {
    const secret      = new TextEncoder().encode(env.req_secret('JWT_SECRET', 'dev-secret-change-me'))
    const { payload } = await jose.jwtVerify(token, secret, { algorithms: ['HS256'] })
    return { ok: true, account_id: payload.sub as string }
  } catch {
    return { ok: false, res: NextResponse.json(models.err_response('Invalid session', 'UNAUTHORIZED'), { status: 401, headers: hdrs }) }
  }
}

// !!! GET /api/v3/integrations/discord/guilds/[guild_id] !!! \\

/**
 * @description full detail for the Manage page: binding row + panels + channels + roles + mod log.
 *   verifies ownership by account_id. returns 404 kalau guild ga di-bind ke current user.
 * @param {NextRequest} req
 * @param {string} guild_id
 * @returns {NextResponse} 200 { binding, panels, channels, roles } | 401 | 404
 */
export async function handle_guild_detail(req: NextRequest, guild_id: string): Promise<NextResponse> {

  const ip   = middleware.get_client_ip(req)
  const rl   = rate_limit.check_rate_limit(`integ:discord:guild:${ip}`, __rl_api_public.window_ms, __rl_api_public.max)
  const hdrs = rate_limit.rate_limit_headers(__rl_api_public.max, rl.remaining, rl.reset_ms)
  if (!rl.allowed) {
    return NextResponse.json(models.err_response('Rate limit exceeded', 'RATE_LIMIT'), { status: 429, headers: hdrs })
  }

  const auth = await __auth_session(req, hdrs)
  if (!auth.ok) return auth.res

  const binding = await bot_guild_config_get(guild_id).catch(() => null)
  if (!binding || binding.account_id !== auth.account_id) {
    return NextResponse.json(models.err_response('Server not found', 'NOT_FOUND'), { status: 404, headers: hdrs })
  }

  // - fanout fetches: panels (DB) + guild identity (name/icon) + channels + roles + bot's per-guild - \\
  // - member profile + bot's global user profile + bot application description (all Discord).      - \\
  // - errors degrade to empty/null so the page can still render with whatever did succeed.         - \\
  const [panels, guild_info, channels, roles, bot_member, bot_user, bot_app] = await Promise.all([
    bot_guild_panels_for_guild(guild_id).catch(() => []),
    fetch_guild_info(guild_id).catch(() => null),
    fetch_guild_channels(guild_id).catch(() => []),
    fetch_guild_roles(guild_id).catch(() => []),
    fetch_bot_member(guild_id).catch(() => null),
    fetch_bot_user().catch(() => null),
    fetch_bot_application().catch(() => null),
  ])

  // - resolve effective avatar/banner URLs. priority: per-guild override → bot's global → null.    - \\
  // - has_custom_* tracks "user has set a per-guild override" (drives the Reset affordance in UI). - \\
  // - `a_`-prefixed hashes are animated GIFs; everything else is png.                              - \\
  const bot_user_id = bot_member?.user_id ?? bot_user?.id ?? null
  const guild_avatar_url = bot_member?.avatar && bot_user_id
    ? `https://cdn.discordapp.com/guilds/${guild_id}/users/${bot_user_id}/avatars/${bot_member.avatar}.${bot_member.avatar.startsWith('a_') ? 'gif' : 'png'}?size=128`
    : null
  const guild_banner_url = bot_member?.banner && bot_user_id
    ? `https://cdn.discordapp.com/guilds/${guild_id}/users/${bot_user_id}/banners/${bot_member.banner}.${bot_member.banner.startsWith('a_') ? 'gif' : 'png'}?size=600`
    : null
  const global_avatar_url = bot_user?.avatar
    ? `https://cdn.discordapp.com/avatars/${bot_user.id}/${bot_user.avatar}.${bot_user.avatar.startsWith('a_') ? 'gif' : 'png'}?size=128`
    : null
  const global_banner_url = bot_user?.banner
    ? `https://cdn.discordapp.com/banners/${bot_user.id}/${bot_user.banner}.${bot_user.banner.startsWith('a_') ? 'gif' : 'png'}?size=600`
    : null

  const bot_member_payload = (bot_member || bot_user) ? {
    user_id           : bot_user_id,
    nick              : bot_member?.nick ?? null,
    avatar_url        : guild_avatar_url ?? global_avatar_url,         // - effective: per-guild override > bot default - \\
    banner_url        : guild_banner_url ?? global_banner_url,
    global_avatar_url : global_avatar_url,
    global_banner_url : global_banner_url,
    has_custom_avatar : bot_member?.avatar != null,
    has_custom_banner : bot_member?.banner != null,
    current_username  : bot_user?.username ?? null,                    // - bot's actual Discord username - \\
    current_bio       : bot_app?.description ?? null,                  // - application description (global, set in Dev Portal) - \\
    current_member_bio: binding.bot_bio ?? null,                       // - per-guild bot bio (dashboard cache, migration 106) - \\
  } : null

  const guild_icon_url = guild_info ? discord_guild_icon_url(guild_info.id, guild_info.icon) : null

  // - assignable-roles filter: Discord only lets a bot grant roles strictly below its own highest role  - \\
  // - position. find the bot's top position from its role IDs, then drop anything at-or-above it.       - \\
  // - if the bot has no roles (only @everyone), nothing is assignable except @everyone — which is        - \\
  // - already filtered out by fetch_guild_roles. so we degrade to "no roles assignable" gracefully.      - \\
  const bot_role_ids        = new Set(bot_member?.roles ?? [])
  const bot_highest_position = roles
    .filter(r => bot_role_ids.has(r.id))
    .reduce((max, r) => Math.max(max, r.position), 0)
  const assignable_roles = roles.filter(r => r.position < bot_highest_position)

  return NextResponse.json(
    models.ok_response({
      binding: {
        guild_id          : binding.guild_id,
        account_id        : binding.account_id,
        modlog_channel_id : binding.mod_log_channel_id,
        modlog_webhook_url: binding.modlog_webhook_url,
        created_at        : binding.created_at,
        updated_at        : binding.updated_at,
      },
      guild: guild_info ? {
        id      : guild_info.id,
        name    : guild_info.name,
        icon_url: guild_icon_url,
      } : null,
      panels  : panels.map(p => ({
        id                            : p.id,
        channel_id                    : p.channel_id,
        message_id                    : p.message_id,
        project_uuid                  : p.project_uuid,
        manager_role_id               : p.manager_role_id,
        buyer_role_id                 : p.buyer_role_id,
        panel_title                   : p.panel_title,
        panel_description             : p.panel_description,
        loader_script_text            : p.loader_script_text,
        auto_role_sync                : p.auto_role_sync,
        auto_unwhitelist_expired_keys : p.auto_unwhitelist_expired_keys,
        created_at                    : p.created_at,
      })),
      channels  : channels,
      roles     : assignable_roles,
      bot_member: bot_member_payload,
    }),
    { status: 200, headers: hdrs },
  )

}

// !!! PATCH /api/v3/integrations/discord/guilds/[guild_id] !!! \\

interface __patch_body {
  modlog_channel_id  ?: string | null
  modlog_webhook_url ?: string | null
}

/**
 * @description update mod log destination for the guild. accepts ONE of channel_id or webhook_url
 *   per call (other is set to null to keep the mutex). caller (frontend) controls the radio.
 * @param {NextRequest} req
 * @param {string} guild_id
 * @returns {NextResponse} 200 { binding } | 400 | 401 | 404
 */
export async function handle_guild_patch(req: NextRequest, guild_id: string): Promise<NextResponse> {

  const ip   = middleware.get_client_ip(req)
  const rl   = rate_limit.check_rate_limit(`integ:discord:guild:${ip}`, __rl_api_public.window_ms, __rl_api_public.max)
  const hdrs = rate_limit.rate_limit_headers(__rl_api_public.max, rl.remaining, rl.reset_ms)
  if (!rl.allowed) {
    return NextResponse.json(models.err_response('Rate limit exceeded', 'RATE_LIMIT'), { status: 429, headers: hdrs })
  }

  const auth = await __auth_session(req, hdrs)
  if (!auth.ok) return auth.res

  const existing = await bot_guild_config_get(guild_id).catch(() => null)
  if (!existing || existing.account_id !== auth.account_id) {
    return NextResponse.json(models.err_response('Server not found', 'NOT_FOUND'), { status: 404, headers: hdrs })
  }

  let body: __patch_body
  try {
    body = await req.json() as __patch_body
  } catch {
    return NextResponse.json(models.err_response('Invalid JSON body', 'BAD_REQUEST'), { status: 400, headers: hdrs })
  }

  // - webhook URL validation: must be a Discord webhook URL when provided non-null/non-empty - \\
  if (typeof body.modlog_webhook_url === 'string' && body.modlog_webhook_url.length > 0) {
    if (!/^https:\/\/(?:[a-z]+\.)?discord(?:app)?\.com\/api\/webhooks\/\d+\//.test(body.modlog_webhook_url)) {
      return NextResponse.json(models.err_response('Webhook URL must be a Discord webhook', 'BAD_REQUEST'), { status: 400, headers: hdrs })
    }
  }

  // - mutex: setting one nulls the other. send-both-null is also valid (clears both). - \\
  let next_channel = existing.mod_log_channel_id
  let next_webhook = existing.modlog_webhook_url

  if ('modlog_channel_id' in body) {
    const v = body.modlog_channel_id ?? null
    next_channel = v
    if (v != null) next_webhook = null
  }
  if ('modlog_webhook_url' in body) {
    const v = body.modlog_webhook_url ?? null
    next_webhook = v
    if (v != null) next_channel = null
  }

  const updated = await bot_guild_config_upsert(guild_id, {
    account_id         : existing.account_id,                  // - unchanged - \\
    api_key_hash       : existing.api_key_hash,                // - unchanged - \\
    api_key_ciphertext : existing.api_key_ciphertext,
    mod_log_channel_id : next_channel,
    modlog_webhook_url : next_webhook,
  })

  return NextResponse.json(
    models.ok_response({
      binding: {
        guild_id          : updated.guild_id,
        account_id        : updated.account_id,
        modlog_channel_id : updated.mod_log_channel_id,
        modlog_webhook_url: updated.modlog_webhook_url,
        updated_at        : updated.updated_at,
      },
    }),
    { status: 200, headers: hdrs },
  )

}

// !!! DELETE /api/v3/integrations/discord/guilds/[guild_id] !!! \\

/**
 * @description "Logout" — clear the api_key fields on this guild's config but keep everything else
 *   (account binding, panels, mod log settings, project links). lets the user disconnect now and
 *   reconnect later via /login without losing their setup. to fully wipe the binding, the user has
 *   to kick the bot from Discord (separate path; not handled here).
 * @param {NextRequest} req
 * @param {string} guild_id
 * @returns {NextResponse} 200 { success: true } | 401 | 404
 */
export async function handle_guild_logout(req: NextRequest, guild_id: string): Promise<NextResponse> {

  const ip   = middleware.get_client_ip(req)
  const rl   = rate_limit.check_rate_limit(`integ:discord:guild:${ip}`, __rl_api_public.window_ms, __rl_api_public.max)
  const hdrs = rate_limit.rate_limit_headers(__rl_api_public.max, rl.remaining, rl.reset_ms)
  if (!rl.allowed) {
    return NextResponse.json(models.err_response('Rate limit exceeded', 'RATE_LIMIT'), { status: 429, headers: hdrs })
  }

  const auth = await __auth_session(req, hdrs)
  if (!auth.ok) return auth.res

  const existing = await bot_guild_config_get(guild_id).catch(() => null)
  if (!existing || existing.account_id !== auth.account_id) {
    return NextResponse.json(models.err_response('Server not found', 'NOT_FOUND'), { status: 404, headers: hdrs })
  }

  await bot_guild_config_clear_key(guild_id)

  return NextResponse.json(models.msg_response('Server disconnected'), { status: 200, headers: hdrs })

}
