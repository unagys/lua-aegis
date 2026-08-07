import { NextRequest, NextResponse } from 'next/server'
import { z }                          from 'zod'
import * as rate_limit                from '@core/security/rateLimit'
import * as middleware                from '@core/security/requestGuard'
import * as projects                  from '@core/database/dal/projects'
import * as models                    from '@/models'
import { __rl_api_public }            from '@/lib/constants'
import { require_account_scope_permission } from '@core/security/workspace_access'
import { workspace_error_response }   from '@/controller/v3/workspaces/v3.workspace_helpers'
import { invite_config_get,
         invite_config_upsert }       from '@core/database/dal/invite_configs'
import { bot_guild_panel_target_for_project,
         type bot_guild_panel_target } from '@core/database/dal/bot_guild_panels'
import { invite_leaderboard,
         invite_cash_distribution_exists,
         invite_ledger_recent,
         invite_payout_by_id,
         invite_payout_settle,
         invite_payouts_list }        from '@core/database/dal/invite_wallets'
import { invite_project_stats }       from '@core/database/dal/invite_attributions'
import { get_supabase }               from '@core/database/supabase'
import { invite_build_slug,
         invite_new_token,
         invite_page_url,
         __invite_default_reward_amount,
         __invite_default_cap,
         __invite_default_min_age_days,
         __invite_default_rate_per_invite,
         __invite_default_points_per_unit,
         __invite_default_maturation_days } from '@/lib/invite/config'
import { invite_currency_codes,
         invite_default_cash_currency }     from '@/lib/invite/currency'
import type { invite_reward_config_row } from '@/models/db'

// - dashboard-facing invite-rewards config (per project). GET returns the current config (or a disabled  - \\
// - default), PUT upserts. slug + slug_token are minted once on first save and never rotate, so the      - \\
// - shared /invite/<slug> link stays stable.                                                             - \\

const __milestone_schema = z.object({
  count: z.number().int().min(1).max(10000),
  bonus: z.number().int().min(0).max(100000),
})

const __config_schema = z.object({
  enabled                     : z.boolean().optional(),
  qualify_mode                : z.enum(['join', 'redeem', 'redeem_exec']).optional(),
  reward_type                 : z.enum(['whitelist_days', 'free_key', 'discord_role', 'points', 'cash']).optional(),
  reward_amount               : z.number().int().min(0).max(3650).optional(),
  milestones                  : z.array(__milestone_schema).max(20).optional(),
  per_inviter_cap             : z.number().int().min(0).max(100000).optional(),
  min_invitee_account_age_days: z.number().int().min(0).max(365).optional(),
  invitee_bonus_enabled       : z.boolean().optional(),
  invitee_bonus_amount        : z.number().int().min(0).max(3650).optional(),
  reward_role_id              : z.string().regex(/^\d{17,20}$/).nullable().optional(),
  rules_text                  : z.string().max(4000).nullable().optional(),
  // - economy knobs (migration 126). amounts are integers in the reward_currency unit (points, or cash  - \\
  // - minor units e.g. cents). budget_cap is owner-funded; budget_spent is server-managed, never set.   - \\
  rate_per_invite             : z.number().int().min(0).max(1000000).optional(),
  redeem_reward_type          : z.enum(['whitelist_days', 'free_key', 'discord_role']).optional(),
  points_per_unit             : z.number().int().min(1).max(1000000).optional(),
  budget_cap                  : z.number().int().min(0).max(1000000000).optional(),
  cash_currency_code          : z.string().trim().transform(value => value.toUpperCase())
    .refine(value => invite_currency_codes().includes(value), 'Unsupported cash currency').optional(),
  payout_enabled              : z.boolean().optional(),
  min_payout_threshold        : z.number().int().min(0).max(1000000000).optional(),
  maturation_days             : z.number().int().min(0).max(365).optional(),
  // - farm caps (migration 131). 0 disables a cap; both degrade the payout to zero rather than       - \\
  // - rejecting the attribution, so an invitee is never punished for the inviter's behaviour.        - \\
  max_per_ip_prefix           : z.number().int().min(0).max(1000).optional(),
  max_qualify_per_hour        : z.number().int().min(0).max(10000).optional(),
})

// - owner-side settlement of a cash payout request. provider_ref is the external transfer id the owner  - \\
// - pastes back (PayPal batch id, bank ref); optional because a failure has nothing to reference.        - \\
const __payout_settle_schema = z.object({
  payout_id   : z.string().uuid(),
  status      : z.enum(['paid', 'failed', 'reversed']),
  provider_ref: z.string().trim().min(1).max(200).nullable().optional(),
})

/**
 * @description shape the dashboard renders: the stored row plus the derived public page URL. a project
 *   with no row yet reports a disabled default so the form has sane starting values.
 * @param {invite_reward_config_row | null} row
 * @param {bot_guild_panel_target | null} panel_target
 * @param {boolean} cash_currency_locked
 * @returns {object}
 */
function __present(row: invite_reward_config_row | null, panel_target: bot_guild_panel_target | null, cash_currency_locked: boolean) {

  const target_status = panel_target
    ? { ready: true, guild_id: panel_target.guild_id, channel_id: panel_target.channel_id }
    : { ready: false, guild_id: null, channel_id: null }

  if (!row) {
    return {
      enabled                     : false,
      slug                        : null,
      qualify_mode                : 'redeem',
      reward_type                 : 'whitelist_days',
      reward_amount               : __invite_default_reward_amount,
      milestones                  : [],
      per_inviter_cap             : __invite_default_cap,
      min_invitee_account_age_days: __invite_default_min_age_days,
      invitee_bonus_enabled       : false,
      invitee_bonus_amount        : 0,
      reward_role_id              : null,
      rules_text                  : null,
      invite_channel_id           : null,
      reward_currency             : 'points',
      rate_per_invite             : __invite_default_rate_per_invite,
      redeem_reward_type          : 'whitelist_days',
      points_per_unit             : __invite_default_points_per_unit,
      budget_cap                  : 0,
      budget_spent                : 0,
      cash_currency_code          : invite_default_cash_currency,
      cash_currency_locked        : false,
      payout_enabled              : false,
      min_payout_threshold        : 0,
      maturation_days             : __invite_default_maturation_days,
      max_per_ip_prefix           : 3,
      max_qualify_per_hour        : 10,
      page_url                    : null,
      panel_target                : target_status,
    }
  }

  return {
    enabled                     : row.enabled,
    slug                        : row.slug,
    qualify_mode                : row.qualify_mode,
    reward_type                 : row.reward_type,
    reward_amount               : row.reward_amount,
    milestones                  : row.milestones,
    per_inviter_cap             : row.per_inviter_cap,
    min_invitee_account_age_days: row.min_invitee_account_age_days,
    invitee_bonus_enabled       : row.invitee_bonus_enabled,
    invitee_bonus_amount        : row.invitee_bonus_amount,
    reward_role_id              : row.reward_role_id,
    rules_text                  : row.rules_text,
    invite_channel_id           : row.invite_channel_id,
    reward_currency             : row.reward_currency,
    rate_per_invite             : row.rate_per_invite,
    redeem_reward_type          : row.redeem_reward_type,
    points_per_unit             : row.points_per_unit,
    budget_cap                  : row.budget_cap,
    budget_spent                : row.budget_spent,
    cash_currency_code          : row.cash_currency_code ?? invite_default_cash_currency,
    cash_currency_locked        : cash_currency_locked,
    payout_enabled              : row.payout_enabled,
    min_payout_threshold        : row.min_payout_threshold,
    maturation_days             : row.maturation_days,
    max_per_ip_prefix           : row.max_per_ip_prefix,
    max_qualify_per_hour        : row.max_qualify_per_hour,
    page_url                    : invite_page_url(row.slug),
    panel_target                : target_status,
  }

}

/**
 * @description GET /api/v3/projects/:project_uuid/invites/config — read the project's invite config.
 * @param {NextRequest} req
 * @param {{ project_uuid: string }} params
 * @returns {Promise<NextResponse>}
 */
export async function handle_invite_config_get(req: NextRequest, params: { project_uuid: string }): Promise<NextResponse> {

  const ip   = middleware.get_client_ip(req)
  const rl   = rate_limit.check_rate_limit(`invite_cfg_get:${ip}`, __rl_api_public.window_ms, __rl_api_public.max)
  const hdrs = rate_limit.rate_limit_headers(__rl_api_public.max, rl.remaining, rl.reset_ms)
  if (!rl.allowed) return NextResponse.json(models.err_response('Rate limit exceeded', 'RATE_LIMIT'), { status: 429, headers: hdrs })

  let owner_id: string
  try { owner_id = (await require_account_scope_permission(req, 'projects_view')).owner_id }
  catch (error) { return workspace_error_response(error, hdrs) }

  const project = await projects.project_by_id(params.project_uuid, owner_id).catch(() => null)
  if (!project) return NextResponse.json(models.err_response('Project not found', 'NOT_FOUND'), { status: 404, headers: hdrs })

  const [row, panel_target, cash_currency_locked] = await Promise.all([
    invite_config_get(project.id).catch(() => null),
    bot_guild_panel_target_for_project(project.id).catch(() => null),
    invite_cash_distribution_exists(project.id).catch(() => false),
  ])
  return NextResponse.json(models.ok_response({ config: __present(row, panel_target, cash_currency_locked) }), { headers: hdrs })

}

/**
 * @description PUT /api/v3/projects/:project_uuid/invites/config — upsert the project's invite config.
 *   mints slug + slug_token on first create.
 * @param {NextRequest} req
 * @param {{ project_uuid: string }} params
 * @returns {Promise<NextResponse>}
 */
export async function handle_invite_config_put(req: NextRequest, params: { project_uuid: string }): Promise<NextResponse> {

  const ip   = middleware.get_client_ip(req)
  const rl   = rate_limit.check_rate_limit(`invite_cfg_put:${ip}`, __rl_api_public.window_ms, __rl_api_public.max)
  const hdrs = rate_limit.rate_limit_headers(__rl_api_public.max, rl.remaining, rl.reset_ms)
  if (!rl.allowed) return NextResponse.json(models.err_response('Rate limit exceeded', 'RATE_LIMIT'), { status: 429, headers: hdrs })

  let owner_id: string
  try { owner_id = (await require_account_scope_permission(req, 'projects_manage')).owner_id }
  catch (error) { return workspace_error_response(error, hdrs) }

  const project = await projects.project_by_id(params.project_uuid, owner_id).catch(() => null)
  if (!project) return NextResponse.json(models.err_response('Project not found', 'NOT_FOUND'), { status: 404, headers: hdrs })

  const guard = middleware.guard_request(req, { require_json: true })
  if (!guard.ok) return NextResponse.json(models.err_response(guard.error, 'BAD_REQUEST'), { status: 400, headers: hdrs })

  let body: unknown
  try { body = await req.json() }
  catch { return NextResponse.json(models.err_response('Invalid JSON', 'BAD_REQUEST'), { status: 400, headers: hdrs }) }

  const parsed = __config_schema.safeParse(body)
  if (!parsed.success) return NextResponse.json(models.err_response(parsed.error.issues[0].message, 'VALIDATION'), { status: 422, headers: hdrs })

  const [existing, panel_target, cash_currency_locked] = await Promise.all([
    invite_config_get(project.id).catch(() => null),
    bot_guild_panel_target_for_project(project.id).catch(() => null),
    invite_cash_distribution_exists(project.id).catch(() => null),
  ])

  if (cash_currency_locked === null) {
    return NextResponse.json(models.err_response('Could not verify cash currency history', 'CURRENCY_CHECK_FAILED'), { status: 500, headers: hdrs })
  }

  // - reward_type=discord_role requires a role id, else the reward can never be delivered. - \\
  if (parsed.data.reward_type === 'discord_role' && !parsed.data.reward_role_id) {
    return NextResponse.json(models.err_response('A reward role is required for the Discord role reward', 'VALIDATION'), { status: 422, headers: hdrs })
  }

  // - points redeeming into a role also needs a role id. - \\
  if (parsed.data.redeem_reward_type === 'discord_role' && parsed.data.reward_role_id === undefined && parsed.data.reward_type === 'points') {
    if (!existing?.reward_role_id && !parsed.data.reward_role_id) {
      return NextResponse.json(models.err_response('A reward role is required to redeem points into a Discord role', 'VALIDATION'), { status: 422, headers: hdrs })
    }
  }

  // - PAYOUT GUARDRAILS. resolve against the post-patch state, not the request body: turning payout on   - \\
  // - while leaving an old zero budget cap or a zero maturation window in place is the same broken combo - \\
  // - as sending them together.                                                                          - \\
  const __payout_on   = parsed.data.payout_enabled  ?? existing?.payout_enabled  ?? false
  const __budget_cap  = parsed.data.budget_cap      ?? existing?.budget_cap      ?? 0
  const __maturation  = parsed.data.maturation_days ?? existing?.maturation_days ?? 0
  const __mode        = parsed.data.qualify_mode    ?? existing?.qualify_mode    ?? 'redeem'
  const __type        = parsed.data.reward_type     ?? existing?.reward_type     ?? 'whitelist_days'
  const __enabled     = parsed.data.enabled         ?? existing?.enabled         ?? false
  const __cash_rate   = parsed.data.rate_per_invite ?? existing?.rate_per_invite ?? 0
  const __cash_code   = parsed.data.cash_currency_code ?? existing?.cash_currency_code ?? invite_default_cash_currency

  if (__type === 'cash' && __cash_rate <= 0) {
    return NextResponse.json(models.err_response('Reward per invite must be greater than zero for cash rewards', 'INVALID_CASH_RATE'), { status: 422, headers: hdrs })
  }

  if (__type === 'cash' && __budget_cap <= 0) {
    return NextResponse.json(models.err_response('Maximum total payout must be greater than zero for cash rewards', 'INVALID_CASH_BUDGET'), { status: 422, headers: hdrs })
  }

  if (__type === 'cash' && __budget_cap < __cash_rate) {
    return NextResponse.json(models.err_response('Maximum total payout must cover at least one reward', 'INVALID_CASH_BUDGET'), { status: 422, headers: hdrs })
  }

  if (cash_currency_locked && existing?.cash_currency_code && __cash_code !== existing.cash_currency_code) {
    return NextResponse.json(models.err_response('Cash currency cannot change after rewards have been distributed', 'CASH_CURRENCY_LOCKED'), { status: 409, headers: hdrs })
  }

  if (__enabled && !panel_target) {
    return NextResponse.json(
      models.err_response('Set up a project panel before enabling Invite Rewards', 'PROJECT_PANEL_REQUIRED'),
      { status: 422, headers: hdrs },
    )
  }

  if (__payout_on) {
    if (__budget_cap <= 0) {
      return NextResponse.json(models.err_response('Set a positive budget cap before enabling payouts', 'VALIDATION'), { status: 422, headers: hdrs })
    }
    // - the maturation window is the only thing standing between a farm and irreversible cash. a - \\
    // - reversal after payout cannot claw money back out of someone's bank account.               - \\
    if (__maturation < 7) {
      return NextResponse.json(models.err_response('Payouts require a maturation hold of at least 7 days', 'VALIDATION'), { status: 422, headers: hdrs })
    }
  }

  // - 'join' mode pays the instant an account joins the guild, and never sees the invitee's browser —  - \\
  // - so neither the cluster cap nor any device signal can apply. it stays available for points, but    - \\
  // - cash and payouts are off the table: that combination is a free money printer for alt farms.       - \\
  if (__mode === 'join' && (__type === 'cash' || __payout_on)) {
    return NextResponse.json(
      models.err_response('Join mode cannot pay cash or enable payouts — it has no way to tell alt accounts apart. Use Redeem mode for cash rewards.', 'VALIDATION'),
      { status: 422, headers: hdrs },
    )
  }

  const patch: Partial<Omit<invite_reward_config_row, 'project_id' | 'created_at' | 'updated_at'>> = { ...parsed.data }

  // - reward_currency is derived, never client-set: cash reward_type → cash wallet, everything else       - \\
  // - accrues (or ignores) points. keeps the wallet/ledger currency unambiguous.                          - \\
  const __effective_type = parsed.data.reward_type ?? existing?.reward_type ?? 'whitelist_days'
  patch.reward_currency  = __effective_type === 'cash' ? 'cash' : 'points'
  patch.cash_currency_code = __cash_code

  // - mint the stable public identifiers once, on first save. - \\
  if (!existing) {
    patch.slug       = invite_build_slug()
    patch.slug_token = invite_new_token()
  }

  const saved = await invite_config_upsert(project.id, patch).catch(() => null)
  if (!saved) return NextResponse.json(models.err_response('Failed to save config', 'INTERNAL'), { status: 500, headers: hdrs })

  return NextResponse.json(models.ok_response({ config: __present(saved, panel_target, cash_currency_locked) }), { headers: hdrs })

}

/**
 * @description GET /api/v3/projects/:project_uuid/invites/overview — owner audit view: budget status,
 *   leaderboard, recent wallet ledger, and cash payout requests. read-only, dashboard-scoped.
 * @param {NextRequest} req
 * @param {{ project_uuid: string }} params
 * @returns {Promise<NextResponse>}
 */
export async function handle_invite_overview(req: NextRequest, params: { project_uuid: string }): Promise<NextResponse> {

  const ip   = middleware.get_client_ip(req)
  const rl   = rate_limit.check_rate_limit(`invite_overview:${ip}`, __rl_api_public.window_ms, __rl_api_public.max)
  const hdrs = rate_limit.rate_limit_headers(__rl_api_public.max, rl.remaining, rl.reset_ms)
  if (!rl.allowed) return NextResponse.json(models.err_response('Rate limit exceeded', 'RATE_LIMIT'), { status: 429, headers: hdrs })

  let owner_id: string
  try { owner_id = (await require_account_scope_permission(req, 'projects_view')).owner_id }
  catch (error) { return workspace_error_response(error, hdrs) }

  const project = await projects.project_by_id(params.project_uuid, owner_id).catch(() => null)
  if (!project) return NextResponse.json(models.err_response('Project not found', 'NOT_FOUND'), { status: 404, headers: hdrs })

  const cfg = await invite_config_get(project.id).catch(() => null)
  const [rows, ledger, payouts, stats] = await Promise.all([
    invite_leaderboard(project.id, 10).catch(() => []),
    invite_ledger_recent(project.id, 25).catch(() => []),
    invite_payouts_list(project.id, 25).catch(() => []),
    invite_project_stats(project.id).catch(() => ({ total: 0, qualified: 0, pending: 0, active_inviters: 0 })),
  ])

  const profiles = await __overview_profiles(project.id, rows.map(r => r.inviter_discord_id)).catch(() => new Map<string, { username: string | null; avatar: string | null }>())
  const extras   = await __overview_user_extra(project.id, rows.map(r => r.inviter_discord_id)).catch(() => new Map<string, { invite_code: string | null; balance: number; joined_at: string | null }>())
  const leaderboard = rows.map((r, i) => {
    const p = profiles.get(r.inviter_discord_id)
    const x = extras.get(r.inviter_discord_id)
    return {
      rank           : i + 1,
      discord_id     : r.inviter_discord_id,
      username       : p?.username ?? `User ${r.inviter_discord_id.slice(-4)}`,
      avatar_url     : p?.avatar ?? null,
      qualified_count: r.qualified_count,
      lifetime_earned: r.lifetime_earned,
      balance        : x?.balance ?? 0,
      invite_code    : x?.invite_code ?? null,
      invite_url     : x?.invite_code ? `https://discord.gg/${x.invite_code}` : null,
      joined_at      : x?.joined_at ?? null,
    }
  })

  return NextResponse.json(models.ok_response({
    currency   : cfg?.reward_type === 'cash' ? (cfg.cash_currency_code ?? invite_default_cash_currency) : 'points',
    reward_type: cfg?.reward_type ?? 'whitelist_days',
    budget     : { cap: cfg?.budget_cap ?? 0, spent: cfg?.budget_spent ?? 0, exhausted: (cfg?.budget_cap ?? 0) > 0 && (cfg?.budget_spent ?? 0) >= (cfg?.budget_cap ?? 0) },
    stats      : {
      total_invites    : stats.total,
      qualified_invites: stats.qualified,
      pending_invites  : stats.pending,
      active_inviters  : stats.active_inviters,
      points_distributed: cfg?.budget_spent ?? 0,
      conversion_pct   : stats.total > 0 ? Math.round((stats.qualified / stats.total) * 100) : 0,
    },
    leaderboard,
    ledger,
    payouts,
  }), { headers: hdrs })

}

/**
 * @description PATCH /api/v3/projects/:project_uuid/invites/payouts — settle one pending cash payout as
 *   paid / failed / reversed. the RPC refunds the wallet on failed + reversed, so this endpoint is the
 *   owner's only mutating hook into the payout lifecycle.
 * @param {NextRequest} req
 * @param {{ project_uuid: string }} params
 * @returns {Promise<NextResponse>}
 */
export async function handle_invite_payout_settle(req: NextRequest, params: { project_uuid: string }): Promise<NextResponse> {

  const ip   = middleware.get_client_ip(req)
  const rl   = rate_limit.check_rate_limit(`invite_payout_settle:${ip}`, __rl_api_public.window_ms, __rl_api_public.max)
  const hdrs = rate_limit.rate_limit_headers(__rl_api_public.max, rl.remaining, rl.reset_ms)
  if (!rl.allowed) return NextResponse.json(models.err_response('Rate limit exceeded', 'RATE_LIMIT'), { status: 429, headers: hdrs })

  let owner_id: string
  try { owner_id = (await require_account_scope_permission(req, 'projects_manage')).owner_id }
  catch (error) { return workspace_error_response(error, hdrs) }

  const project = await projects.project_by_id(params.project_uuid, owner_id).catch(() => null)
  if (!project) return NextResponse.json(models.err_response('Project not found', 'NOT_FOUND'), { status: 404, headers: hdrs })

  const guard = middleware.guard_request(req, { require_json: true })
  if (!guard.ok) return NextResponse.json(models.err_response(guard.error, 'BAD_REQUEST'), { status: 400, headers: hdrs })

  let body: unknown
  try { body = await req.json() }
  catch { return NextResponse.json(models.err_response('Invalid JSON', 'BAD_REQUEST'), { status: 400, headers: hdrs }) }

  const parsed = __payout_settle_schema.safeParse(body)
  if (!parsed.success) return NextResponse.json(models.err_response(parsed.error.issues[0].message, 'VALIDATION'), { status: 422, headers: hdrs })

  // - the settle RPC keys on the payout id alone, so scope has to be proven here: the row must belong to - \\
  // - the project the caller just passed the permission check for.                                       - \\
  const row = await invite_payout_by_id(parsed.data.payout_id).catch(() => null)
  if (!row || row.project_id !== project.id) return NextResponse.json(models.err_response('Payout not found', 'NOT_FOUND'), { status: 404, headers: hdrs })
  if (row.status !== 'pending') return NextResponse.json(models.err_response(`Payout is already ${row.status}`, 'ALREADY_SETTLED'), { status: 409, headers: hdrs })

  const result = await invite_payout_settle(parsed.data.payout_id, parsed.data.status, parsed.data.provider_ref ?? null).catch(() => null)
  if (!result || !result.ok) {
    const reason = result?.reason ?? 'settle_failed'
    const msg    = reason === 'not_pending' ? 'Payout is no longer pending' : 'Could not settle this payout'
    return NextResponse.json(models.err_response(msg, reason.toUpperCase()), { status: 409, headers: hdrs })
  }

  return NextResponse.json(models.ok_response({ payout_id: parsed.data.payout_id, status: result.status ?? parsed.data.status }), { headers: hdrs })

}

/**
 * @description batch-resolve inviter Discord ids → cached username/avatar from the project's whitelist
 *   rows for the owner leaderboard. missing rows fall back to null.
 * @param {string} project_id
 * @param {string[]} discord_ids
 * @returns {Promise<Map<string, { username: string | null; avatar: string | null }>>}
 */
async function __overview_profiles(project_id: string, discord_ids: string[]): Promise<Map<string, { username: string | null; avatar: string | null }>> {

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

/**
 * @description batch-resolve inviter Discord ids → their personal invite code + current wallet balance for
 *   the owner Users list. wallet-only inviters (no link yet) still appear. missing rows fall back to zero.
 * @param {string} project_id
 * @param {string[]} discord_ids
 * @returns {Promise<Map<string, { invite_code: string | null; balance: number; joined_at: string | null }>>}
 */
async function __overview_user_extra(project_id: string, discord_ids: string[]): Promise<Map<string, { invite_code: string | null; balance: number; joined_at: string | null }>> {

  const out = new Map<string, { invite_code: string | null; balance: number; joined_at: string | null }>()
  if (discord_ids.length === 0) return out
  const sb = get_supabase()
  const [links, wallets] = await Promise.all([
    sb.from('invite_links').select('owner_discord_id, invite_code, created_at').eq('project_id', project_id).in('owner_discord_id', discord_ids),
    sb.from('invite_wallets').select('owner_discord_id, balance').eq('project_id', project_id).in('owner_discord_id', discord_ids),
  ])
  const bal = new Map<string, number>()
  for (const w of (wallets.data as { owner_discord_id?: string; balance?: number }[] | null) ?? []) {
    if (w.owner_discord_id) bal.set(w.owner_discord_id, w.balance ?? 0)
  }
  for (const l of (links.data as { owner_discord_id?: string; invite_code?: string; created_at?: string }[] | null) ?? []) {
    if (l.owner_discord_id) out.set(l.owner_discord_id, { invite_code: l.invite_code ?? null, balance: bal.get(l.owner_discord_id) ?? 0, joined_at: l.created_at ?? null })
  }
  for (const [id, b] of bal) {
    if (!out.has(id)) out.set(id, { invite_code: null, balance: b, joined_at: null })
  }
  return out

}
