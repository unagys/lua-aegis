import { NextRequest, NextResponse }   from 'next/server'
import * as rate_limit                 from '@core/security/rateLimit'
import * as middleware                 from '@core/security/requestGuard'
import * as models                     from '@/models'
import { __rl_api_public }            from '@/lib/constants'
import { clamp_int4 }                  from '@/lib/int4'
import { encrypt_webhook }             from '@core/crypto/webhook_cipher'
import * as projects                   from '@core/database/dal/projects'
import * as account_registry           from '@core/database/dal/account_registry'
import * as plan_enforcement           from '@core/security/plan_enforcement'
import { is_at_least }                 from '@/lib/plan_limits'
import { make_endpoint_cache }         from '@core/cache/_simple_endpoint_cache'
import { proj_users_cache_invalidate } from '@core/cache/projects_users_cache'
import { rewards_overview_cache_invalidate } from '@core/cache/rewards_overview_cache'
import { account_details_cache_invalidate }  from '@core/cache/account_details_cache'
import type { project_list_item }     from '@/models'
import { require_workspace_permission } from '@core/security/workspace_access'
import { record_workspace_activity }     from '@core/database/dal/workspace_activity'
import { workspace_error_response }     from '@/controller/v3/workspaces/v3.workspace_helpers'

// - cache project list by owner_id · 60s TTL · invalidated by every project mutation below. - \\
const __projects_list_cache = make_endpoint_cache('projects:list:owner', 60)

/**
 * @description fan-out cache invalidation for every Redis key that holds owner-scoped project
 *   data. projects appear in:
 *     (1) GET /api/v3/projects → `projects:list:owner:<id>`
 *     (2) GET /api/v3/projects/users → `proj:users:owner:<id>`
 *     (3) GET /api/v3/rewards/<owner> → `rewards:overview:<id>`'s `projects[]` array
 *     (4) GET /api/v3/accounts/<owner>/details → `acct:details:full:<id>` + `acct:details:lite:<id>`
 *         (embeds projects + their scripts + aggregated user counts)
 *   any project mutation invalidates all four. exported so v3.projects_detail.controller.ts can
 *   reuse it on update + delete, and so script_manage / user_actions can include the same payload
 *   busts for their owner-scoped mutations.
 * @param {string} owner_id
 * @returns {Promise<void>}
 */
export async function __invalidate_owner_project_caches(owner_id: string): Promise<void> {

  await Promise.all([
    proj_users_cache_invalidate(owner_id),
    rewards_overview_cache_invalidate(owner_id),
    __projects_list_cache.invalidate(owner_id),
    account_details_cache_invalidate(owner_id),
  ])

}

/**
 * @description GET /api/v3/projects — list all projects owned by the authed user, each with their scripts
 * @param {NextRequest} req
 * @returns {NextResponse} 200 { projects: project_list_item[] } | 401 | 429
 */
export async function handle_projects(req: NextRequest): Promise<NextResponse> {

  const ip   = middleware.get_client_ip(req)
  const rl   = rate_limit.check_rate_limit(`projects:${ip}`, __rl_api_public.window_ms, __rl_api_public.max)
  const hdrs = rate_limit.rate_limit_headers(__rl_api_public.max, rl.remaining, rl.reset_ms)

  if (!rl.allowed) {
    return NextResponse.json(models.err_response('Rate limit exceeded', 'RATE_LIMIT'), { status: 429, headers: hdrs })
  }

  let context
  try {
    context = await require_workspace_permission(req, 'projects_view')
  } catch (error) {
    return workspace_error_response(error, hdrs)
  }
  const owner_id = context.owner_id

  // !!! cache lookup !!! \\
  const __cached = context.scope_type === 'account' ? await __projects_list_cache.get(owner_id) : null
  if (__cached) {
    return NextResponse.json(
      models.ok_response({ projects: __cached as project_list_item[] }),
      { headers: hdrs },
    )
  }

  // - fetch all projects owned by this user from DB - \\
  const rows         = (await projects.projects_by_owner(owner_id))
    .filter(row => context.scope_type === 'account' || context.project_ids.includes(row.id))
  const project_list = rows.map<project_list_item>(row => ({
    id        : row.id,
    name      : row.name,
    uuid      : row.id,
    created_at: new Date(row.created_at).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }),
    scripts   : (row.scripts ?? []).map(s => ({
      id             : s.id,
      project_id     : s.project_id,
      name           : s.name,
      status         : s.status as 'active' | 'inactive' | 'draft',
      version        : s.version,
      uuid           : s.id,
      updated_at     : new Date(s.updated_at).toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }),
      created_at     : new Date(s.created_at).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }),
      ffa_mode       : s.ffa_mode,
      dev_consoles   : s.dev_consoles,
      heartbeat      : s.heartbeat,
      fast_mode      : s.fast_mode,
      auto_sec_update: s.auto_sec_update,
      project_uuid_raw: row.id,
    })),
  }))

  if (context.scope_type === 'account') await __projects_list_cache.seed(owner_id, project_list)

  return NextResponse.json(
    models.ok_response({ projects: project_list }),
    { headers: hdrs },
  )

}

// !!! POST — create project !!! \\

/**
 * @description POST /api/v3/projects — create a new project for the authed user
 * @param {NextRequest} req
 * @returns {NextResponse} 201 { project: project_list_item } | 400 | 401 | 429
 */
export async function handle_create_project(req: NextRequest): Promise<NextResponse> {

  const ip   = middleware.get_client_ip(req)
  const rl   = rate_limit.check_rate_limit(`projects_create:${ip}`, __rl_api_public.window_ms, __rl_api_public.max)
  const hdrs = rate_limit.rate_limit_headers(__rl_api_public.max, rl.remaining, rl.reset_ms)

  if (!rl.allowed) {
    return NextResponse.json(models.err_response('Rate limit exceeded', 'RATE_LIMIT'), { status: 429, headers: hdrs })
  }

  // - guard: must be json, not oversized - \\
  const guard = middleware.guard_request(req, { require_json: true, max_body_kb: 32 })
  if (!guard.ok) {
    return NextResponse.json(models.err_response('Bad request', guard.error), { status: 400, headers: hdrs })
  }

  let context
  try {
    context = await require_workspace_permission(req, 'projects_manage')
  } catch (error) {
    return workspace_error_response(error, hdrs)
  }
  if (!context.is_owner && context.scope_type !== 'account') {
    return NextResponse.json(models.err_response('Creating projects requires account-wide scope', 'FORBIDDEN'), { status: 403, headers: hdrs })
  }
  const owner_id = context.owner_id

  // - parse and validate body - \\
  let body: Record<string, unknown>
  try {
    body = await req.json()
  } catch {
    return NextResponse.json(models.err_response('Invalid JSON body', 'BAD_REQUEST'), { status: 400, headers: hdrs })
  }

  const name        = typeof body.name === 'string' ? body.name.trim() : ''
  const description = typeof body.description === 'string' ? body.description.trim() : null

  if (!name || name.length > 100) {
    return NextResponse.json(
      models.err_response('Project name is required and must be under 100 characters', 'VALIDATION'),
      { status: 400, headers: hdrs },
    )
  }

  // - per-plan project cap. PLAN_LIMITS[plan].projects = max active projects per account. reject - \\
  // - BEFORE DB insert so we don't leave orphan rows on cap-rejection. non-atomic count check       - \\
  // - (acceptable for human-paced clicks; see projects_capacity comment).                            - \\
  const __projects_cap = await plan_enforcement.projects_capacity(owner_id, 1)
  if (!__projects_cap.allowed) {
    return plan_enforcement.plan_limit_response(
      `Reached your plan's ${__projects_cap.cap}-project limit. Upgrade or delete an existing project before adding more.`,
      hdrs,
    )
  }

  // - plan gate: same webhook check as PATCH /api/v3/projects/{uuid}/webhooks. block free users      - \\
  // - from sneaking webhook URLs in at project-creation time (would bypass the dedicated webhook     - \\
  // - endpoint's gate otherwise).                                                                     - \\
  const __setting_any_wh =
    (typeof body.exec_logs_wh   === 'string' && body.exec_logs_wh   !== '') ||
    (typeof body.alert_logs_wh  === 'string' && body.alert_logs_wh  !== '') ||
    (typeof body.deploy_logs_wh === 'string' && body.deploy_logs_wh !== '')
  if (__setting_any_wh) {
    const __plan = (await account_registry.registry_by_uuid(owner_id))?.plan ?? 'free'
    if (!is_at_least(__plan, 'starter')) {
      return plan_enforcement.plan_limit_response(
        'Webhook integrations require a Starter plan or higher. Upgrade to unlock log forwarding.',
        hdrs,
      )
    }
  }

  // - create project + settings in DB - \\
  const row = await projects.project_create({
    owner_id   : owner_id,
    name,
    description,
    settings   : {
      instance_limit        : typeof body.instance_limit         === 'number'  ? clamp_int4(body.instance_limit)    : undefined,
      rbx_account_limit     : typeof body.rbx_account_limit      === 'number'  ? clamp_int4(body.rbx_account_limit) : undefined,
      hwid_reset_cd_h       : typeof body.hwid_reset_cd_h        === 'number'  ? body.hwid_reset_cd_h        : undefined,
      allow_hwid_reset      : typeof body.allow_hwid_reset       === 'boolean' ? body.allow_hwid_reset       : undefined,
      allow_hwid_cloned_keys: typeof body.allow_hwid_cloned_keys === 'boolean' ? body.allow_hwid_cloned_keys : undefined,
      hwidless              : typeof body.hwidless               === 'boolean' ? body.hwidless               : undefined,
      exec_logs_wh          : typeof body.exec_logs_wh           === 'string'  ? (body.exec_logs_wh   ? encrypt_webhook(body.exec_logs_wh)   : null) : undefined,
      alert_logs_wh         : typeof body.alert_logs_wh          === 'string'  ? (body.alert_logs_wh  ? encrypt_webhook(body.alert_logs_wh)  : null) : undefined,
      deploy_logs_wh        : typeof body.deploy_logs_wh         === 'string'  ? (body.deploy_logs_wh ? encrypt_webhook(body.deploy_logs_wh) : null) : undefined,
    },
  })

  const project: project_list_item = {
    id        : row.id,
    name      : row.name,
    uuid      : row.id,
    created_at: new Date(row.created_at).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }),
    scripts   : [],
  }

  await __invalidate_owner_project_caches(owner_id)

  if (!context.is_owner) {
    record_workspace_activity({
      owner_id    : owner_id,
      actor_id    : context.actor_id,
      action      : 'project.created',
      target_type : 'project',
      target_label: row.name,
      metadata    : { project_id: row.id },
    })
  }

  return NextResponse.json(
    models.ok_response({ project }),
    { status: 201, headers: hdrs },
  )

}
