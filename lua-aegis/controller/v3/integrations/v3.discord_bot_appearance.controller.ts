import { NextRequest, NextResponse }          from 'next/server'
import * as jose                              from 'jose'
import * as rate_limit                        from '@core/security/rateLimit'
import * as middleware                        from '@core/security/requestGuard'
import * as models                            from '@/models'
import * as env                               from '@/lib/env'
import { __rl_api_public }                    from '@/lib/constants'
import { bot_guild_config_get,
         bot_guild_config_upsert }           from '@core/database/dal/bot_guild_configs'
import { account_by_id }                      from '@core/database/dal/accounts'
import { invalidate_bot_member_cache }       from '@core/integrations/discord_guild'

// - Phase 5: per-guild bot appearance. Max plan only. Customizes the bot's member profile in ONE - \\
// - specific guild (avatar / banner / nickname). NOT persisted in our DB — Discord stores it.     - \\
// - shared bot model: changing here ga affect other customers' servers. delivered via             - \\
// - PATCH https://discord.com/api/v10/guilds/{guild.id}/members/@me with bot token.               - \\

const __discord_member_url = (guild_id: string) => `https://discord.com/api/v10/guilds/${guild_id}/members/@me`

// !!! VALIDATION CONSTANTS !!! \\

const __nick_max         = 32
const __bio_max          = 190               // - Discord guild member bio cap - \\
const __avatar_max_bytes = 8 * 1024 * 1024   // - Discord allows up to ~10 MB for member assets; we cap at 8 MB to be safe - \\
const __banner_max_bytes = 8 * 1024 * 1024

// !!! REQUEST BODY !!! \\

interface __body {
  avatar ?: string | null      // - base64 (with or without data: prefix), or null to clear - \\
  banner ?: string | null
  nick   ?: string | null      // - 1-32 chars, or null to clear - \\
  bio    ?: string | null      // - 0-190 chars, or null/empty to clear - \\
}

/**
 * @description normalize image input to the canonical Discord-friendly data URL format. Discord
 *   accepts both raw base64 and full data URLs; we always send the prefixed form for clarity.
 *   returns null when input is null. throws on malformed input (caller treats as 400).
 * @param {string} raw
 * @returns {string}
 */
function __normalize_image_data(raw: string): string {

  const trimmed = raw.trim()

  if (trimmed.startsWith('data:image/')) {
    // - already a data URL — verify it has the base64 payload separator - \\
    if (!trimmed.includes(';base64,')) throw new Error('Image must be base64-encoded data URL')
    return trimmed
  }

  // - raw base64 → guess mime as png (Discord accepts png/jpg/gif/webp); fix to png to keep it simple - \\
  // - this is best-effort; caller (frontend) is expected to send a data URL with proper mime.          - \\
  if (!/^[A-Za-z0-9+/=\s]+$/.test(trimmed)) throw new Error('Image must be base64')
  return `data:image/png;base64,${trimmed.replace(/\s/g, '')}`

}

/**
 * @description rough size estimate from a base64 data URL. base64 inflates ~4/3 over raw bytes, so we
 *   compute raw bytes = floor(b64_chars * 3 / 4). returns Infinity for malformed input so callers can
 *   reject as oversize.
 * @param {string} data_url
 * @returns {number} approximate raw byte size
 */
function __estimate_bytes(data_url: string): number {
  const comma = data_url.indexOf(',')
  if (comma < 0) return Infinity
  const b64_len = data_url.length - comma - 1
  return Math.floor(b64_len * 3 / 4)
}

// !!! HANDLER !!! \\

/**
 * @description POST /api/v3/integrations/discord/guilds/[guild_id]/bot-appearance
 *   updates the bot's per-guild member profile (avatar/banner/nickname). plan-gated to Max only.
 *   ONLY fields present in the request body are touched; pass `null` to clear a field.
 * @param {NextRequest} req
 * @param {string} guild_id
 * @returns {NextResponse} 200 { applied } | 400 | 401 | 402 | 404 | 502
 */
export async function handle_bot_appearance(req: NextRequest, guild_id: string): Promise<NextResponse> {

  const ip   = middleware.get_client_ip(req)
  const rl   = rate_limit.check_rate_limit(`integ:discord:bot_appearance:${ip}`, __rl_api_public.window_ms, __rl_api_public.max)
  const hdrs = rate_limit.rate_limit_headers(__rl_api_public.max, rl.remaining, rl.reset_ms)
  if (!rl.allowed) {
    return NextResponse.json(models.err_response('Rate limit exceeded', 'RATE_LIMIT'), { status: 429, headers: hdrs })
  }

  // - session auth - \\
  const token = req.cookies.get('__atmc__sess__')?.value
  if (!token) {
    return NextResponse.json(models.err_response('Unauthorized', 'UNAUTHORIZED'), { status: 401, headers: hdrs })
  }

  let account_id: string
  try {
    const secret      = new TextEncoder().encode(env.req_secret('JWT_SECRET', 'dev-secret-change-me'))
    const { payload } = await jose.jwtVerify(token, secret, { algorithms: ['HS256'] })
    account_id        = payload.sub as string
  } catch {
    return NextResponse.json(models.err_response('Invalid session', 'UNAUTHORIZED'), { status: 401, headers: hdrs })
  }

  // - ownership check: account must own the guild binding - \\
  const binding = await bot_guild_config_get(guild_id).catch(() => null)
  if (!binding || binding.account_id !== account_id) {
    return NextResponse.json(models.err_response('Server not found', 'NOT_FOUND'), { status: 404, headers: hdrs })
  }

  // - plan gate: max plan only. 402 PAYMENT_REQUIRED communicates "upgrade needed" cleanly. - \\
  const account = await account_by_id(account_id).catch(() => null)
  if (!account) {
    return NextResponse.json(models.err_response('Account not found', 'NOT_FOUND'), { status: 404, headers: hdrs })
  }
  if (account.plan !== 'max') {
    return NextResponse.json(
      models.err_response('Bot appearance customization requires the Max plan', 'PLAN_REQUIRED'),
      { status: 402, headers: hdrs },
    )
  }

  // - parse body - \\
  let body: __body
  try {
    body = await req.json() as __body
  } catch {
    return NextResponse.json(models.err_response('Invalid JSON body', 'BAD_REQUEST'), { status: 400, headers: hdrs })
  }

  // - validate + build Discord PATCH payload - \\
  const patch: Record<string, string | null> = {}

  if ('nick' in body) {
    const v = body.nick
    if (v != null) {
      if (typeof v !== 'string') {
        return NextResponse.json(models.err_response('Nick must be a string or null', 'BAD_REQUEST'), { status: 400, headers: hdrs })
      }
      if (v.length === 0 || v.length > __nick_max) {
        return NextResponse.json(models.err_response(`Nick must be 1-${__nick_max} characters`, 'BAD_REQUEST'), { status: 400, headers: hdrs })
      }
    }
    patch.nick = v ?? null
  }

  if ('bio' in body) {
    const v = body.bio
    if (v != null) {
      if (typeof v !== 'string') {
        return NextResponse.json(models.err_response('Bio must be a string or null', 'BAD_REQUEST'), { status: 400, headers: hdrs })
      }
      if (v.length > __bio_max) {
        return NextResponse.json(models.err_response(`Bio must be at most ${__bio_max} characters`, 'BAD_REQUEST'), { status: 400, headers: hdrs })
      }
    }
    // - empty string clears the per-guild bio (Discord treats "" as no bio) - \\
    patch.bio = (typeof v === 'string' && v.length === 0) ? null : (v ?? null)
  }

  for (const key of ['avatar', 'banner'] as const) {
    if (!(key in body)) continue
    const v = body[key]
    if (v == null) {
      patch[key] = null
      continue
    }
    if (typeof v !== 'string') {
      return NextResponse.json(models.err_response(`${key} must be a base64 string or null`, 'BAD_REQUEST'), { status: 400, headers: hdrs })
    }
    let normalized: string
    try {
      normalized = __normalize_image_data(v)
    } catch (e) {
      return NextResponse.json(models.err_response(`${key}: ${(e as Error).message}`, 'BAD_REQUEST'), { status: 400, headers: hdrs })
    }
    const max = key === 'avatar' ? __avatar_max_bytes : __banner_max_bytes
    if (__estimate_bytes(normalized) > max) {
      return NextResponse.json(
        models.err_response(`${key} too large (max ${Math.floor(max / 1024 / 1024)} MB)`, 'BAD_REQUEST'),
        { status: 400, headers: hdrs },
      )
    }
    patch[key] = normalized
  }

  if (Object.keys(patch).length === 0) {
    return NextResponse.json(models.err_response('Nothing to update', 'BAD_REQUEST'), { status: 400, headers: hdrs })
  }

  // - call Discord with bot token - \\
  // - user-bot's token: this is the bot that's actually IN the customer's guild, so PATCH                - \\
  // - /guilds/{id}/members/@me hits the user-bot's per-guild member profile, not some other bot.         - \\
  const bot_token = process.env.DISCORD_USER_BOT_TOKEN ?? process.env.DISCORD_BOT_TOKEN ?? ''
  if (!bot_token) {
    return NextResponse.json(models.err_response('Bot not configured on server', 'INTERNAL'), { status: 500, headers: hdrs })
  }

  let res: Response
  try {
    res = await fetch(__discord_member_url(guild_id), {
      method : 'PATCH',
      headers: {
        authorization : `Bot ${bot_token}`,
        'content-type': 'application/json',
      },
      body   : JSON.stringify(patch),
    })
  } catch (e) {
    console.log('[ - BOT_APPEARANCE - ] Discord network error:', (e as Error).message)
    return NextResponse.json(models.err_response('Failed to reach Discord', 'BAD_GATEWAY'), { status: 502, headers: hdrs })
  }

  if (!res.ok) {
    let detail = `Discord returned ${res.status}`
    try {
      const body = await res.json() as { message?: string }
      if (body?.message) detail = body.message
    } catch { /* ignore parse error */ }
    // - 403 typically = bot needs CHANGE_NICKNAME permission in this server. surface clearly. - \\
    return NextResponse.json(
      models.err_response(detail, res.status === 403 ? 'FORBIDDEN' : 'BAD_GATEWAY'),
      { status: res.status === 403 ? 403 : 502, headers: hdrs },
    )
  }

  // - bust cached bot member profile so the next GET /guilds/[id] returns fresh avatar/banner/nick - \\
  invalidate_bot_member_cache(guild_id)

  // - persist bio in our DB as the dashboard display source-of-truth: Discord's GET member object   - \\
  // - doesn't reliably echo back the per-guild bio, so without this the field reads empty on reload. - \\
  // - best-effort: a DB hiccup here mustn't fail an already-applied Discord change.                  - \\
  if ('bio' in patch) {
    await bot_guild_config_upsert(guild_id, { bot_bio: patch.bio }).catch((e) => {
      console.log('[ - BOT_APPEARANCE - ] bio persist failed:', (e as Error).message)
    })
  }

  return NextResponse.json(
    models.ok_response({ applied: Object.keys(patch) }),
    { status: 200, headers: hdrs },
  )

}
