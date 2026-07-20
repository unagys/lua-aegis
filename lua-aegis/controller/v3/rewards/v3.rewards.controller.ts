import { NextRequest, NextResponse }  from 'next/server'
import * as rate_limit                from '@core/security/rateLimit'
import * as middleware                from '@core/security/requestGuard'
import * as models                    from '@/models'
import { __rl_api_public }           from '@/lib/constants'
import * as account_registry          from '@core/database/dal/account_registry'
import * as projects                  from '@core/database/dal/projects'
import * as rewards                   from '@core/database/dal/rewards'
import * as reward_checkpoints        from '@core/database/dal/reward_checkpoints'
import * as reward_clicks             from '@core/database/dal/reward_clicks'
import * as reward_analytics          from '@core/database/dal/reward_analytics'
import * as shape                     from '@/controller/v3/rewards/_shape'
import { rewards_overview_cache_get,
         rewards_overview_cache_seed } from '@core/cache/rewards_overview_cache'
import type { rewards_response,
              reward_item_api }       from '@/models'
import { require_workspace_permission } from '@core/security/workspace_access'
import { workspace_error_response }     from '@/controller/v3/workspaces/v3.workspace_helpers'

// - cached portion of the rewards overview · everything that's slow-changing config. NOT cached:    - \\
// -  postback_token (secret) + today's live click blend (must be minute-fresh). assembled into the   - \\
// -  full response by the controller on every request.                                                - \\
interface __cached_rewards_overview {
  account_no_secret      : Omit<rewards_response['account'], 'postback_token'>
  projects               : rewards_response['projects']
  reward_items           : reward_item_api[]
  reward_ids             : string[]
  historical_rollup_rows : Awaited<ReturnType<typeof reward_analytics.analytics_daily_in_window>>
}

/**
 * @description GET /api/v3/rewards/[uuid] — return all rewards, analytics, and checkpoints
 *   for the authenticated account identified by the given uuid
 * @param {NextRequest} req
 * @param {{ uuid: string }} params
 * @returns {NextResponse} 200 rewards_response | 401 | 403 | 404 | 429
 */
export async function handle_rewards(req: NextRequest, params: { uuid: string }): Promise<NextResponse> {

  const ip   = middleware.get_client_ip(req)
  const rl   = rate_limit.check_rate_limit(`rewards:${ip}`, __rl_api_public.window_ms, __rl_api_public.max)
  const hdrs = rate_limit.rate_limit_headers(__rl_api_public.max, rl.remaining, rl.reset_ms)

  if (!rl.allowed) {
    return NextResponse.json(
      models.err_response('Rate limit exceeded', 'RATE_LIMIT'),
      { status: 429, headers: hdrs },
    )
  }

  let context
  try {
    context = await require_workspace_permission(req, 'rewards_view')
  } catch (error) {
    return workspace_error_response(error, hdrs)
  }

  const { uuid } = params

  // - only the account owner may view their own rewards - \\
  if (context.actor_id !== uuid) {
    return NextResponse.json(
      models.err_response('Forbidden', 'FORBIDDEN'),
      { status: 403, headers: hdrs },
    )
  }

  // - always fresh-fetched outside the cache (secret + minute-fresh data) - \\
  const owner_id       = context.owner_id
  const postback_token = context.is_owner ? await account_registry.ensure_postback_token(owner_id).catch(() => null) : null
  const today_iso      = new Date().toISOString().slice(0, 10)

  // !!! cache lookup · slow-moving config + 30-day rollup served from Redis when warm !!! \\
  const __cached_raw = context.is_owner ? await rewards_overview_cache_get(owner_id) : null
  let   __cached: __cached_rewards_overview | null = __cached_raw as __cached_rewards_overview | null

  if (!__cached) {

    const account = await account_registry.registry_by_uuid(owner_id)
    if (!account) {
      return NextResponse.json(
        models.err_response('Account not found', 'NOT_FOUND'),
        { status: 404, headers: hdrs },
      )
    }

    // - fetch projects from DB - \\
    const projs = (await projects.projects_by_owner(owner_id).catch(() => []))
      .filter(project => context.scope_type === 'account' || context.project_ids.includes(project.id))
    const proj_by_id = new Map(projs.map(p => [p.id, { uuid: p.id, name: p.name }]))

    // - fetch rewards + checkpoints for the owner (N+1 collapsed to a single payload via cache) - \\
    const reward_rows = (await rewards.rewards_by_owner(owner_id).catch(() => []))
      .filter(reward => proj_by_id.has(reward.project_id))

    const reward_items: reward_item_api[] = []
    for (const r of reward_rows) {
      const [cps, cp_stats] = await Promise.all([
        reward_checkpoints.checkpoints_by_reward(r.id).catch(() => []),
        reward_checkpoints.checkpoint_stats_by_reward(r.id).catch(() => new Map<string, { completed: number; canceled: number; avg_time_s: number }>()),
      ])
      const proj = proj_by_id.get(r.project_id) ?? { uuid: r.project_id, name: 'Unknown project' }
      reward_items.push(shape.shape_reward_item(r, cps, proj, cp_stats))
    }

    // - historical 30-day rollup (excludes today by date filter further below at blend time) - \\
    const reward_ids            = reward_rows.map(r => r.id)
    const historical_rollup_rows = reward_ids.length === 0
      ? []
      : await reward_analytics.analytics_daily_in_window(reward_ids, 30).catch(() => [])

    __cached = {
      account_no_secret: {
        uuid            : account.uuid,
        email           : context.is_owner ? account.email ?? '' : '',
        reg_discord_id  : context.is_owner ? account.discord_id ?? '' : '',
        plan            : account.plan,
        reg_date_unix   : account.reg_date_unix,
        expiry_date_unix: context.is_owner ? account.expiry_date_unix : 0,
        server_region   : account.server_region,
        account_id      : '',
      },
      projects: projs.map(p => ({ uuid: p.id, name: p.name, desc: p.description ?? '' })),
      reward_items,
      reward_ids,
      historical_rollup_rows,
    }

    if (context.is_owner) await rewards_overview_cache_seed(owner_id, __cached)

  }

  // !!! always-fresh layer · today's clicks blended with cached historical rollup !!! \\
  // - P2.9 read path — historical from reward_analytics_daily rollup (cached above), today live    - \\
  // - from reward_clicks. blend_analytics merges; when the rollup is empty this falls back to       - \\
  // - today-only data naturally.                                                                     - \\
  const analytics = __cached.reward_ids.length === 0
    ? shape.empty_analytics()
    : await (async () => {
        const today_clicks = await reward_clicks.clicks_in_window(__cached!.reward_ids, 1).catch(() => [])
        const historical   = __cached!.historical_rollup_rows.filter(r => r.date < today_iso)
        const today_only   = today_clicks.filter(c => c.started_at.slice(0, 10) === today_iso)
        return shape.blend_analytics(historical, today_only)
      })()

  const response: rewards_response = {
    account: {
      ...__cached.account_no_secret,
      email           : context.is_owner ? __cached.account_no_secret.email : '',
      reg_discord_id  : context.is_owner ? __cached.account_no_secret.reg_discord_id : '',
      expiry_date_unix: context.is_owner ? __cached.account_no_secret.expiry_date_unix : 0,
      postback_token,
    },
    projects: __cached.projects,
    rewards : __cached.reward_items,
    analytics,
  }

  return NextResponse.json(models.ok_response(response), { headers: hdrs })

}
