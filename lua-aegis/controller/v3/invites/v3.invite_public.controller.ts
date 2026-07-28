import { NextRequest, NextResponse } from 'next/server'
import { z }                          from 'zod'
import * as rate_limit                from '@core/security/rateLimit'
import * as middleware                from '@core/security/requestGuard'
import * as models                    from '@/models'
import { get_supabase }               from '@core/database/supabase'
import { __rl_api_public,
         __rl_key_generate }          from '@/lib/constants'
import { invite_config_by_token }     from '@core/database/dal/invite_configs'
import { invite_link_get,
         invite_link_upsert }         from '@core/database/dal/invite_links'
import { invite_counts_for,
         invite_reward_earned }       from '@core/database/dal/invite_attributions'
import { invite_wallet_get,
         invite_wallet_matured,
         invite_wallet_redeem,
         invite_payout_request,
         invite_leaderboard }         from '@core/database/dal/invite_wallets'
import { read_visitor_discord }       from '@/controller/v3/rewards/v3.rewards_oauth.controller'
import { invite_page_url }            from '@/lib/invite/config'
import { invite_discord_create,
         invite_discord_assign_role } from '@/controller/v3/invites/_invite_common'
import type { invite_reward_config_row } from '@/models/db'

// - public /invite/<slug> API: read-only info (rules + reward), the cookie-scoped identity + progress,   - \\
// - and the invite-link create/reuse. no dashboard cookie — the visitor is an end-user, not an owner.    - \\

/**
 * @description the public, non-secret slice of a config the page renders (rules + reward terms). never
 *   leaks the project uuid or owner internals.
 * @param {invite_reward_config_row} cfg
 * @param {string | null} project_name
 * @returns {object}
 */
function __public_config(cfg: invite_reward_config_row, project_name: string | null) {

  return {
    slug         : cfg.slug,
    slug_token   : cfg.slug_token,
    enabled      : cfg.enabled,
    project_name : project_name,
    qualify_mode : cfg.qualify_mode,
    reward_type  : cfg.reward_type,
    reward_amount: cfg.reward_amount,
    per_inviter_cap             : cfg.per_inviter_cap,
    min_invitee_account_age_days: cfg.min_invitee_account_age_days,
    milestones   : cfg.milestones,
    rules_text   : cfg.rules_text,
    // - economy terms the inviter page renders (rate + how points/cash convert). budget_exhausted flags   - \\
    // - that new earns are paused until the owner tops up the cap.                                        - \\
    reward_currency     : cfg.reward_currency,
    rate_per_invite     : cfg.rate_per_invite,
    redeem_reward_type  : cfg.redeem_reward_type,
    points_per_unit     : cfg.points_per_unit,
    payout_enabled      : cfg.payout_enabled,
    min_payout_threshold: cfg.min_payout_threshold,
    maturation_days     : cfg.maturation_days,
    budget_exhausted    : cfg.budget_cap > 0 && cfg.budget_spent >= cfg.budget_cap,
  }

}

// - the effective per-invite value the inviter earns: rate (fallback reward_amount). shown on the page   - \\
// - so "you earn X per invite" is always accurate.                                                       - \\
function __effective_rate(cfg: invite_reward_config_row): number {

  return cfg.rate_per_invite > 0 ? cfg.rate_per_invite : cfg.reward_amount

}

/**
 * @description look up a project's display name for public branding. null when missing.
 * @param {string} project_id
 * @returns {Promise<string | null>}
 */
async function __project_name(project_id: string): Promise<string | null> {

  const { data } = await get_supabase().from('projects').select('name').eq('id', project_id).maybeSingle()
  return (data as { name?: string } | null)?.name ?? null

}

/**
 * @description resolve the Discord guild + channel the invite should be minted on. channel prefers the
 *   config override, else the guild's panel channel. null guild → owner hasn't linked the bot.
 * @param {string} project_id
 * @param {string | null} channel_override
 * @returns {Promise<{ guild_id: string; channel_id: string | null } | null>}
 */
async function __guild_target(project_id: string, channel_override: string | null): Promise<{ guild_id: string; channel_id: string | null } | null> {

  const { data } = await get_supabase()
    .from('bot_guild_configs')
    .select('guild_id, panel_channel_id')
    .eq('project_uuid', project_id)
    .maybeSingle()
  const row = data as { guild_id?: string; panel_channel_id?: string | null } | null
  if (!row?.guild_id) return null
  return { guild_id: row.guild_id, channel_id: channel_override ?? row.panel_channel_id ?? null }

}

/**
 * @description GET /api/v3/invites/s/<slug_token> — public rules + reward terms for the page. no auth.
 * @param {NextRequest} req
 * @param {{ slug_token: string }} params
 * @returns {Promise<NextResponse>}
 */
export async function handle_invite_info(req: NextRequest, params: { slug_token: string }): Promise<NextResponse> {

  const ip = middleware.get_client_ip(req)
  const rl = rate_limit.check_rate_limit(`invite_info:${ip}`, __rl_api_public.window_ms, __rl_api_public.max)
  const hdrs = rate_limit.rate_limit_headers(__rl_api_public.max, rl.remaining, rl.reset_ms)
  if (!rl.allowed) return NextResponse.json(models.err_response('Rate limit exceeded', 'RATE_LIMIT'), { status: 429, headers: hdrs })

  const cfg = await invite_config_by_token(params.slug_token).catch(() => null)
  if (!cfg || !cfg.enabled) return NextResponse.json(models.err_response('Invite not found', 'NOT_FOUND'), { status: 404, headers: hdrs })

  const name = await __project_name(cfg.project_id).catch(() => null)
  return NextResponse.json(models.ok_response({ config: __public_config(cfg, name) }), { headers: hdrs })

}

/**
 * @description GET /api/v3/invites/me?token=<slug_token> — the signed-in visitor's identity + progress.
 *   returns authed:false (still 200) when no visitor cookie, so the page can render the sign-in state.
 * @param {NextRequest} req
 * @returns {Promise<NextResponse>}
 */
export async function handle_invite_me(req: NextRequest): Promise<NextResponse> {

  const ip = middleware.get_client_ip(req)
  const rl = rate_limit.check_rate_limit(`invite_me:${ip}`, __rl_api_public.window_ms, __rl_api_public.max)
  const hdrs = rate_limit.rate_limit_headers(__rl_api_public.max, rl.remaining, rl.reset_ms)
  if (!rl.allowed) return NextResponse.json(models.err_response('Rate limit exceeded', 'RATE_LIMIT'), { status: 429, headers: hdrs })

  const token = req.nextUrl.searchParams.get('token') ?? ''
  const cfg   = await invite_config_by_token(token).catch(() => null)
  if (!cfg || !cfg.enabled) return NextResponse.json(models.err_response('Invite not found', 'NOT_FOUND'), { status: 404, headers: hdrs })

  const name    = await __project_name(cfg.project_id).catch(() => null)
  const visitor = await read_visitor_discord(req).catch(() => null)

  if (!visitor) {
    return NextResponse.json(models.ok_response({ authed: false, config: __public_config(cfg, name) }), { headers: hdrs })
  }

  const [counts, earned, link] = await Promise.all([
    invite_counts_for(cfg.project_id, visitor.discord_id).catch(() => ({ qualified: 0, pending: 0 })),
    invite_reward_earned(cfg.project_id, visitor.discord_id).catch(() => 0),
    invite_link_get(cfg.project_id, visitor.discord_id).catch(() => null),
  ])

  // - economy wallet block (points / cash). null for legacy reward_types so the page just hides it.       - \\
  const is_econ = cfg.reward_type === 'points' || cfg.reward_type === 'cash'
  let wallet: { balance: number; lifetime_earned: number; currency: string; matured: number } | null = null
  if (is_econ) {
    const w = await invite_wallet_get(cfg.project_id, visitor.discord_id).catch(() => null)
    if (w) {
      const matured = cfg.reward_type === 'cash'
        ? await invite_wallet_matured(cfg.project_id, visitor.discord_id, w.balance, cfg.maturation_days).catch(() => 0)
        : w.balance
      wallet = { balance: w.balance, lifetime_earned: w.lifetime_earned, currency: w.currency, matured }
    } else {
      wallet = { balance: 0, lifetime_earned: 0, currency: cfg.reward_currency, matured: 0 }
    }
  }

  return NextResponse.json(models.ok_response({
    authed  : true,
    visitor : { discord_id: visitor.discord_id, username: visitor.username, avatar: visitor.avatar },
    config  : __public_config(cfg, name),
    progress: {
      qualified   : counts.qualified,
      pending     : counts.pending,
      reward_earned: earned,
      reward_unit : cfg.reward_type,
      cap         : cfg.per_inviter_cap,
    },
    wallet  : wallet,
    invite  : link ? { code: link.invite_code, url: `https://discord.gg/${link.invite_code}` } : null,
    page_url: invite_page_url(cfg.slug),
  }), { headers: hdrs })

}

/**
 * @description POST /api/v3/invites/link?token=<slug_token> — create or reuse the visitor's personal
 *   Discord invite for this project. requires the visitor cookie. rate-limited per identity.
 * @param {NextRequest} req
 * @returns {Promise<NextResponse>}
 */
export async function handle_invite_link(req: NextRequest): Promise<NextResponse> {

  const ip = middleware.get_client_ip(req)
  const rl_ip = rate_limit.check_rate_limit(`invite_link_ip:${ip}`, __rl_api_public.window_ms, __rl_api_public.max)
  const hdrs  = rate_limit.rate_limit_headers(__rl_api_public.max, rl_ip.remaining, rl_ip.reset_ms)
  if (!rl_ip.allowed) return NextResponse.json(models.err_response('Rate limit exceeded', 'RATE_LIMIT'), { status: 429, headers: hdrs })

  const token = req.nextUrl.searchParams.get('token') ?? ''
  const cfg   = await invite_config_by_token(token).catch(() => null)
  if (!cfg || !cfg.enabled) return NextResponse.json(models.err_response('Invite not found', 'NOT_FOUND'), { status: 404, headers: hdrs })

  const visitor = await read_visitor_discord(req).catch(() => null)
  if (!visitor) return NextResponse.json(models.err_response('Sign in with Discord first', 'UNAUTHORIZED'), { status: 401, headers: hdrs })

  // - per-identity throttle on the (expensive) Discord invite-create call. - \\
  const rl_id = rate_limit.check_rate_limit(`invite_link:${visitor.discord_id}`, __rl_key_generate.window_ms, __rl_key_generate.max)
  if (!rl_id.allowed) return NextResponse.json(models.err_response('Too many attempts — try again shortly', 'RATE_LIMIT'), { status: 429, headers: hdrs })

  // - reuse an existing personal link when present (stable link the user can re-share). - \\
  const existing = await invite_link_get(cfg.project_id, visitor.discord_id).catch(() => null)
  if (existing) {
    return NextResponse.json(models.ok_response({ code: existing.invite_code, url: `https://discord.gg/${existing.invite_code}` }), { headers: hdrs })
  }

  const target = await __guild_target(cfg.project_id, cfg.invite_channel_id).catch(() => null)
  if (!target || !target.channel_id) {
    return NextResponse.json(models.err_response('This server is not ready for invites yet — ask the owner to set up the panel channel', 'NOT_CONFIGURED'), { status: 409, headers: hdrs })
  }

  const code = await invite_discord_create(target.channel_id)
  if (!code) {
    return NextResponse.json(models.err_response('Could not create an invite — the bot needs Create Invite permission on the server', 'INVITE_FAILED'), { status: 502, headers: hdrs })
  }

  await invite_link_upsert({ invite_code: code, project_id: cfg.project_id, guild_id: target.guild_id, owner_discord_id: visitor.discord_id }).catch(() => {})

  return NextResponse.json(models.ok_response({ code, url: `https://discord.gg/${code}` }), { headers: hdrs })

}

const __redeem_schema = z.object({ units: z.number().int().min(1).max(100000) })
const __payout_schema = z.object({ amount: z.number().int().min(1).max(1000000000) })

/**
 * @description POST /api/v3/invites/wallet/redeem?token=<slug_token> — spend points from the visitor's
 *   wallet into the owner-configured reward. requires the visitor cookie. rate-limited per identity. a
 *   Discord-role redeem is fulfilled here via the bot token; whitelist_days is applied inside the RPC.
 * @param {NextRequest} req
 * @returns {Promise<NextResponse>}
 */
export async function handle_invite_redeem(req: NextRequest): Promise<NextResponse> {

  const ip   = middleware.get_client_ip(req)
  const rl   = rate_limit.check_rate_limit(`invite_redeem_ip:${ip}`, __rl_api_public.window_ms, __rl_api_public.max)
  const hdrs = rate_limit.rate_limit_headers(__rl_api_public.max, rl.remaining, rl.reset_ms)
  if (!rl.allowed) return NextResponse.json(models.err_response('Rate limit exceeded', 'RATE_LIMIT'), { status: 429, headers: hdrs })

  const token = req.nextUrl.searchParams.get('token') ?? ''
  const cfg   = await invite_config_by_token(token).catch(() => null)
  if (!cfg || !cfg.enabled) return NextResponse.json(models.err_response('Invite not found', 'NOT_FOUND'), { status: 404, headers: hdrs })
  if (cfg.reward_type !== 'points') return NextResponse.json(models.err_response('This program does not use redeemable points', 'NOT_REDEEMABLE'), { status: 409, headers: hdrs })

  const visitor = await read_visitor_discord(req).catch(() => null)
  if (!visitor) return NextResponse.json(models.err_response('Sign in with Discord first', 'UNAUTHORIZED'), { status: 401, headers: hdrs })

  const rl_id = rate_limit.check_rate_limit(`invite_redeem:${visitor.discord_id}`, __rl_key_generate.window_ms, __rl_key_generate.max)
  if (!rl_id.allowed) return NextResponse.json(models.err_response('Too many attempts — try again shortly', 'RATE_LIMIT'), { status: 429, headers: hdrs })

  let body: unknown
  try { body = await req.json() }
  catch { return NextResponse.json(models.err_response('Invalid JSON', 'BAD_REQUEST'), { status: 400, headers: hdrs }) }
  const parsed = __redeem_schema.safeParse(body)
  if (!parsed.success) return NextResponse.json(models.err_response(parsed.error.issues[0].message, 'VALIDATION'), { status: 422, headers: hdrs })

  const result = await invite_wallet_redeem(cfg.project_id, visitor.discord_id, parsed.data.units).catch(() => null)
  if (!result || !result.ok) {
    const reason = result?.reason ?? 'redeem_failed'
    const msg    = reason === 'insufficient' ? 'Not enough points for that redemption' : 'Could not redeem right now'
    return NextResponse.json(models.err_response(msg, reason.toUpperCase()), { status: 409, headers: hdrs })
  }

  // - fulfil a Discord-role redeem via the bot token (whitelist_days already applied in the RPC). - \\
  if (result.needs_role && result.reward_role_id && result.guild_id) {
    await invite_discord_assign_role(result.guild_id, visitor.discord_id, result.reward_role_id).catch(() => false)
  }

  return NextResponse.json(models.ok_response({
    redeem_type : result.redeem_type,
    units       : result.units,
    spent       : result.spent,
    balance     : result.balance,
    applied_days: result.applied_days ?? 0,
  }), { headers: hdrs })

}

/**
 * @description POST /api/v3/invites/payout/request?token=<slug_token> — reserve a cash payout from the
 *   visitor's matured wallet balance. requires the visitor cookie + a payout-enabled cash program.
 * @param {NextRequest} req
 * @returns {Promise<NextResponse>}
 */
export async function handle_invite_payout(req: NextRequest): Promise<NextResponse> {

  const ip   = middleware.get_client_ip(req)
  const rl   = rate_limit.check_rate_limit(`invite_payout_ip:${ip}`, __rl_api_public.window_ms, __rl_api_public.max)
  const hdrs = rate_limit.rate_limit_headers(__rl_api_public.max, rl.remaining, rl.reset_ms)
  if (!rl.allowed) return NextResponse.json(models.err_response('Rate limit exceeded', 'RATE_LIMIT'), { status: 429, headers: hdrs })

  const token = req.nextUrl.searchParams.get('token') ?? ''
  const cfg   = await invite_config_by_token(token).catch(() => null)
  if (!cfg || !cfg.enabled) return NextResponse.json(models.err_response('Invite not found', 'NOT_FOUND'), { status: 404, headers: hdrs })
  if (cfg.reward_type !== 'cash' || !cfg.payout_enabled) return NextResponse.json(models.err_response('Cash payout is not enabled for this program', 'PAYOUT_DISABLED'), { status: 409, headers: hdrs })

  const visitor = await read_visitor_discord(req).catch(() => null)
  if (!visitor) return NextResponse.json(models.err_response('Sign in with Discord first', 'UNAUTHORIZED'), { status: 401, headers: hdrs })

  const rl_id = rate_limit.check_rate_limit(`invite_payout:${visitor.discord_id}`, __rl_key_generate.window_ms, __rl_key_generate.max)
  if (!rl_id.allowed) return NextResponse.json(models.err_response('Too many attempts — try again shortly', 'RATE_LIMIT'), { status: 429, headers: hdrs })

  let body: unknown
  try { body = await req.json() }
  catch { return NextResponse.json(models.err_response('Invalid JSON', 'BAD_REQUEST'), { status: 400, headers: hdrs }) }
  const parsed = __payout_schema.safeParse(body)
  if (!parsed.success) return NextResponse.json(models.err_response(parsed.error.issues[0].message, 'VALIDATION'), { status: 422, headers: hdrs })

  const result = await invite_payout_request(cfg.project_id, visitor.discord_id, parsed.data.amount).catch(() => null)
  if (!result || !result.ok) {
    const reason = result?.reason ?? 'payout_failed'
    const msg    = reason === 'not_matured'     ? 'That amount has not matured yet'
                 : reason === 'below_threshold' ? `Minimum payout is ${result?.min ?? 0}`
                 : 'Could not request a payout right now'
    return NextResponse.json(models.err_response(msg, reason.toUpperCase()), { status: 409, headers: hdrs })
  }

  return NextResponse.json(models.ok_response({ payout_id: result.payout_id, amount: result.amount, balance: result.balance }), { headers: hdrs })

}

/**
 * @description GET /api/v3/invites/leaderboard?token=<slug_token> — top inviters for the program by
 *   qualified-invite count, with usernames resolved from the project's whitelist rows. no auth needed;
 *   marks the caller's own row when a visitor cookie is present.
 * @param {NextRequest} req
 * @returns {Promise<NextResponse>}
 */
export async function handle_invite_leaderboard(req: NextRequest): Promise<NextResponse> {

  const ip   = middleware.get_client_ip(req)
  const rl   = rate_limit.check_rate_limit(`invite_lb:${ip}`, __rl_api_public.window_ms, __rl_api_public.max)
  const hdrs = rate_limit.rate_limit_headers(__rl_api_public.max, rl.remaining, rl.reset_ms)
  if (!rl.allowed) return NextResponse.json(models.err_response('Rate limit exceeded', 'RATE_LIMIT'), { status: 429, headers: hdrs })

  const token = req.nextUrl.searchParams.get('token') ?? ''
  const cfg   = await invite_config_by_token(token).catch(() => null)
  if (!cfg || !cfg.enabled) return NextResponse.json(models.err_response('Invite not found', 'NOT_FOUND'), { status: 404, headers: hdrs })

  const rows    = await invite_leaderboard(cfg.project_id, 10).catch(() => [])
  const visitor = await read_visitor_discord(req).catch(() => null)
  const profiles = await __resolve_profiles(cfg.project_id, rows.map(r => r.inviter_discord_id)).catch(() => new Map<string, { username: string | null; avatar: string | null }>())

  const entries = rows.map((r, i) => {
    const p = profiles.get(r.inviter_discord_id)
    return {
      rank           : i + 1,
      username       : p?.username ?? `User ${r.inviter_discord_id.slice(-4)}`,
      avatar_url     : p?.avatar ?? null,
      qualified_count: r.qualified_count,
      lifetime_earned: r.lifetime_earned,
      is_you         : visitor?.discord_id === r.inviter_discord_id,
    }
  })

  return NextResponse.json(models.ok_response({ currency: cfg.reward_currency, reward_type: cfg.reward_type, entries }), { headers: hdrs })

}

/**
 * @description batch-resolve inviter Discord ids to cached username + avatar from the project's whitelist
 *   rows. missing rows fall back to null so the caller shows a shortened id.
 * @param {string} project_id
 * @param {string[]} discord_ids
 * @returns {Promise<Map<string, { username: string | null; avatar: string | null }>>}
 */
async function __resolve_profiles(project_id: string, discord_ids: string[]): Promise<Map<string, { username: string | null; avatar: string | null }>> {

  const out = new Map<string, { username: string | null; avatar: string | null }>()
  if (discord_ids.length === 0) return out
  const { data } = await get_supabase()
    .from('users').select('discord_id, discord_username, discord_avatar')
    .eq('project_id', project_id).in('discord_id', discord_ids)
  for (const r of (data as { discord_id?: string; discord_username?: string | null; discord_avatar?: string | null }[] | null) ?? []) {
    if (r.discord_id) out.set(r.discord_id, { username: r.discord_username ?? null, avatar: r.discord_avatar ?? null })
  }
  return out

}
