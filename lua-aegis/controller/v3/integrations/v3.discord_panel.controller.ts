import { NextRequest, NextResponse }          from 'next/server'
import * as jose                              from 'jose'
import * as rate_limit                        from '@core/security/rateLimit'
import * as middleware                        from '@core/security/requestGuard'
import * as models                            from '@/models'
import * as env                               from '@/lib/env'
import { __rl_api_public }                    from '@/lib/constants'
import { bot_guild_config_get }              from '@core/database/dal/bot_guild_configs'
import { bot_guild_panel_get,
         bot_guild_panel_update,
         bot_guild_panel_delete,
         type bot_guild_panel_patch }        from '@core/database/dal/bot_guild_panels'
import { delete_discord_message }             from '@core/integrations/discord_guild'

// - dashboard panel ops: edit (title/description/roles/loader) + delete (DB row + Discord message). - \\
// - PATCH is the meat of "Edit Message" / "Manage" inline editing on the Manage page.                - \\

const __panel_title_max  = 256
const __panel_desc_max   = 4000
const __loader_max_chars = 200_000   // - generous; loader scripts are usually <50 KB - \\

// !!! AUTH + AUTHORIZATION HELPER !!! \\

type __auth_panel =
  | { ok: true;  account_id: string; guild_id: string; panel_id: string }
  | { ok: false; res: NextResponse }

async function __auth_owns_panel(
  req       : NextRequest,
  hdrs      : Record<string, string>,
  guild_id  : string,
  panel_id  : string,
): Promise<__auth_panel> {

  const token = req.cookies.get('__atmc__sess__')?.value
  if (!token) {
    return { ok: false, res: NextResponse.json(models.err_response('Unauthorized', 'UNAUTHORIZED'), { status: 401, headers: hdrs }) }
  }

  let account_id: string
  try {
    const secret      = new TextEncoder().encode(env.req_secret('JWT_SECRET', 'dev-secret-change-me'))
    const { payload } = await jose.jwtVerify(token, secret, { algorithms: ['HS256'] })
    account_id        = payload.sub as string
  } catch {
    return { ok: false, res: NextResponse.json(models.err_response('Invalid session', 'UNAUTHORIZED'), { status: 401, headers: hdrs }) }
  }

  // - the guild must be bound to this user - \\
  const binding = await bot_guild_config_get(guild_id).catch(() => null)
  if (!binding || binding.account_id !== account_id) {
    return { ok: false, res: NextResponse.json(models.err_response('Server not found', 'NOT_FOUND'), { status: 404, headers: hdrs }) }
  }

  // - the panel must belong to that guild - \\
  const panel = await bot_guild_panel_get(panel_id).catch(() => null)
  if (!panel || panel.guild_id !== guild_id) {
    return { ok: false, res: NextResponse.json(models.err_response('Panel not found', 'NOT_FOUND'), { status: 404, headers: hdrs }) }
  }

  return { ok: true, account_id, guild_id, panel_id }
}

// !!! PATCH — edit panel fields !!! \\

interface __patch_body {
  panel_title                    ?: string | null
  panel_description              ?: string | null
  manager_role_id                ?: string | null
  buyer_role_id                  ?: string | null
  loader_script_text             ?: string | null
  auto_role_sync                 ?: boolean
  auto_unwhitelist_expired_keys ?: boolean
}

/**
 * @description PATCH /api/v3/integrations/discord/guilds/[guild_id]/panels/[panel_id]
 *   inline edit panel: title/description/manager_role/buyer_role/loader. only fields included in the
 *   request body are touched. snowflake ids are validated to digit-only strings; text length capped.
 *   NOTE: this does NOT re-render the Discord embed message — bot watches DB changes or user must
 *   re-trigger a refresh via Discord command (out of scope v1).
 * @param {NextRequest} req
 * @param {string} guild_id
 * @param {string} panel_id
 * @returns {NextResponse} 200 { panel } | 400 | 401 | 404
 */
export async function handle_panel_patch(req: NextRequest, guild_id: string, panel_id: string): Promise<NextResponse> {

  const ip   = middleware.get_client_ip(req)
  const rl   = rate_limit.check_rate_limit(`integ:discord:panel:${ip}`, __rl_api_public.window_ms, __rl_api_public.max)
  const hdrs = rate_limit.rate_limit_headers(__rl_api_public.max, rl.remaining, rl.reset_ms)
  if (!rl.allowed) {
    return NextResponse.json(models.err_response('Rate limit exceeded', 'RATE_LIMIT'), { status: 429, headers: hdrs })
  }

  const auth = await __auth_owns_panel(req, hdrs, guild_id, panel_id)
  if (!auth.ok) return auth.res

  let body: __patch_body
  try {
    body = await req.json() as __patch_body
  } catch {
    return NextResponse.json(models.err_response('Invalid JSON body', 'BAD_REQUEST'), { status: 400, headers: hdrs })
  }

  const patch: bot_guild_panel_patch = {}

  if ('panel_title' in body) {
    if (body.panel_title != null && body.panel_title.length > __panel_title_max) {
      return NextResponse.json(models.err_response(`Title too long (max ${__panel_title_max})`, 'BAD_REQUEST'), { status: 400, headers: hdrs })
    }
    patch.panel_title = body.panel_title ?? null
  }
  if ('panel_description' in body) {
    if (body.panel_description != null && body.panel_description.length > __panel_desc_max) {
      return NextResponse.json(models.err_response(`Description too long (max ${__panel_desc_max})`, 'BAD_REQUEST'), { status: 400, headers: hdrs })
    }
    patch.panel_description = body.panel_description ?? null
  }
  if ('manager_role_id' in body) {
    const v = body.manager_role_id
    if (v != null && !/^\d{17,20}$/.test(v)) {
      return NextResponse.json(models.err_response('Invalid manager role id', 'BAD_REQUEST'), { status: 400, headers: hdrs })
    }
    patch.manager_role_id = v ?? null
  }
  if ('buyer_role_id' in body) {
    const v = body.buyer_role_id
    if (v != null && !/^\d{17,20}$/.test(v)) {
      return NextResponse.json(models.err_response('Invalid buyer role id', 'BAD_REQUEST'), { status: 400, headers: hdrs })
    }
    patch.buyer_role_id = v ?? null
  }
  if ('loader_script_text' in body) {
    if (body.loader_script_text != null && body.loader_script_text.length > __loader_max_chars) {
      return NextResponse.json(models.err_response(`Loader script too long (max ${__loader_max_chars} chars)`, 'BAD_REQUEST'), { status: 400, headers: hdrs })
    }
    patch.loader_script_text = body.loader_script_text ?? null
  }
  if ('auto_role_sync' in body) {
    if (typeof body.auto_role_sync !== 'boolean') {
      return NextResponse.json(models.err_response('auto_role_sync must be a boolean', 'BAD_REQUEST'), { status: 400, headers: hdrs })
    }
    patch.auto_role_sync = body.auto_role_sync
  }
  if ('auto_unwhitelist_expired_keys' in body) {
    if (typeof body.auto_unwhitelist_expired_keys !== 'boolean') {
      return NextResponse.json(models.err_response('auto_unwhitelist_expired_keys must be a boolean', 'BAD_REQUEST'), { status: 400, headers: hdrs })
    }
    patch.auto_unwhitelist_expired_keys = body.auto_unwhitelist_expired_keys
  }

  if (Object.keys(patch).length === 0) {
    return NextResponse.json(models.err_response('Nothing to update', 'BAD_REQUEST'), { status: 400, headers: hdrs })
  }

  const updated = await bot_guild_panel_update(panel_id, patch)

  return NextResponse.json(
    models.ok_response({
      panel: {
        id                            : updated.id,
        channel_id                    : updated.channel_id,
        message_id                    : updated.message_id,
        project_uuid                  : updated.project_uuid,
        manager_role_id               : updated.manager_role_id,
        buyer_role_id                 : updated.buyer_role_id,
        panel_title                   : updated.panel_title,
        panel_description             : updated.panel_description,
        loader_script_text            : updated.loader_script_text,
        auto_role_sync                : updated.auto_role_sync,
        auto_unwhitelist_expired_keys : updated.auto_unwhitelist_expired_keys,
        updated_at                    : updated.updated_at,
      },
    }),
    { status: 200, headers: hdrs },
  )

}

// !!! DELETE — remove panel + Discord message !!! \\

/**
 * @description DELETE /api/v3/integrations/discord/guilds/[guild_id]/panels/[panel_id]
 *   removes the panel row from DB and best-effort deletes the Discord embed message. Discord delete
 *   failures (e.g., message already gone, missing perms) are non-blocking — DB delete proceeds.
 * @param {NextRequest} req
 * @param {string} guild_id
 * @param {string} panel_id
 * @returns {NextResponse} 200 { success: true } | 401 | 404
 */
export async function handle_panel_delete(req: NextRequest, guild_id: string, panel_id: string): Promise<NextResponse> {

  const ip   = middleware.get_client_ip(req)
  const rl   = rate_limit.check_rate_limit(`integ:discord:panel:${ip}`, __rl_api_public.window_ms, __rl_api_public.max)
  const hdrs = rate_limit.rate_limit_headers(__rl_api_public.max, rl.remaining, rl.reset_ms)
  if (!rl.allowed) {
    return NextResponse.json(models.err_response('Rate limit exceeded', 'RATE_LIMIT'), { status: 429, headers: hdrs })
  }

  const auth = await __auth_owns_panel(req, hdrs, guild_id, panel_id)
  if (!auth.ok) return auth.res

  // - re-fetch panel for the message_id (auth check already validated ownership) - \\
  const panel = await bot_guild_panel_get(panel_id).catch(() => null)
  if (!panel) {
    return NextResponse.json(models.err_response('Panel not found', 'NOT_FOUND'), { status: 404, headers: hdrs })
  }

  // - best-effort: delete the Discord message first (before DB drop) - \\
  if (panel.channel_id && panel.message_id) {
    await delete_discord_message(panel.channel_id, panel.message_id).catch(() => false)
  }

  await bot_guild_panel_delete(panel_id)

  return NextResponse.json(models.msg_response('Panel removed'), { status: 200, headers: hdrs })

}
