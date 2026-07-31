import { NextRequest, NextResponse }    from 'next/server'
import { z }                            from 'zod'
import * as models                      from '@/models'
import * as env                         from '@/lib/env'
import * as rate_limit                  from '@core/security/rateLimit'
import * as middleware                  from '@core/security/requestGuard'
import { __rl_api_public }              from '@/lib/constants'
import { __rl_reward_selftest }         from '@/lib/constants'
import { get_provider_adapter,
         is_retired_provider,
         check_provider_link_host }     from '@core/integrations/rewards'
import * as projects                    from '@core/database/dal/projects'
import * as rewards                     from '@core/database/dal/rewards'
import * as reward_checkpoints          from '@core/database/dal/reward_checkpoints'
import * as reward_credentials          from '@core/database/dal/reward_provider_credentials'
import * as reward_blacklist            from '@core/database/dal/reward_blacklist'
import * as reward_postbacks            from '@core/database/dal/reward_postbacks'
import * as reward_signal_log           from '@core/database/dal/reward_signal_log'
import * as account_registry            from '@core/database/dal/account_registry'
import { bot_guild_config_get }         from '@core/database/dal/bot_guild_configs'
import { plan_checkpoint_cap }          from '@/lib/plan_limits'
import * as shape                       from '@/controller/v3/rewards/_shape'
import { make_endpoint_cache }          from '@core/cache/_simple_endpoint_cache'
import { rewards_overview_cache_invalidate } from '@core/cache/rewards_overview_cache'
import { reward_cache_invalidate,
         checkpoints_cache_invalidate,
         blacklist_cache_invalidate,
         credential_cache_invalidate }  from '@core/cache/reward_cache'
import type { reward_row }              from '@/models/db'
import type { workspace_context }       from '@/models'
import { require_workspace_permission } from '@core/security/workspace_access'

// - cache single reward detail (rewards row + checkpoints + project shell). composite key includes  - \\
// - owner uuid so ownership check at lookup time is still gated by auth (cache value is identical    - \\
// - per-key, but auth runs every request before lookup).                                              - \\
const __reward_detail_cache = make_endpoint_cache('rewards:detail', 60)

// - the four blacklist kinds. used by handle_blacklist_delete to nuke every kind's cache key on a    - \\
// - delete (the row id alone doesn't tell us which kind without a refetch; cheaper to invalidate all). - \\
const __blacklist_kinds: readonly reward_blacklist_kind[] = ['visitor', 'ip', 'discord', 'asn'] as const
const __discord_snowflake_re = /^\d{17,20}$/
const __discord_invite_re    = /^https:\/\/(?:discord\.gg|discord(?:app)?\.com\/invite)\/[A-Za-z0-9_.-]+(?:[/?#].*)?$/

/**
 * @description fan-out cache invalidation after a reward mutation. covers (1) the owner's overview
 *   list, (2) the per-reward detail cache used by GET /api/v3/rewards/[uuid]/[reward_id], and
 *   (3) the visitor-flow caches keyed by reward_id + slug. when `checkpoints` is true, also
 *   busts the visitor-flow checkpoint chain cache. errors swallowed internally by each helper —
 *   awaiting is safe and parallel.
 * @param {string}     owner_id
 * @param {reward_row} reward
 * @param {object}     opts
 * @param {boolean}    opts.checkpoints  also bust the checkpoint chain cache (true for cp CRUD)
 * @returns {Promise<void>}
 */
async function __invalidate_reward_caches(
  owner_id: string,
  reward  : reward_row,
  opts    : { checkpoints?: boolean } = {},
): Promise<void> {

  const jobs: Promise<unknown>[] = [
    rewards_overview_cache_invalidate(owner_id),
    __reward_detail_cache.invalidate(`${owner_id}:${reward.id}`),
    reward_cache_invalidate(reward.id, [reward.slug]),
  ]
  if (opts.checkpoints) jobs.push(checkpoints_cache_invalidate(reward.id))
  await Promise.all(jobs)

}
import { generate_hex_token }           from '@core/integrations/rewards/key_gen'
import { encrypt_destination as lootlabs_encrypt_destination }
                                        from '@core/integrations/rewards/providers/lootlabs'
import { create_short_link as gpl_create_short_link }
                                        from '@core/integrations/rewards/providers/_trust_redirect'
import { __reward_provider_ids,
         type reward_provider,
         type reward_blacklist_kind }   from '@/models/idx/rewards.models'

// !!! AUTH HELPER !!! \\

interface auth_ok { ok: true; sub: string; context: workspace_context }
interface auth_err { ok: false; status: number; error: string; code: string }

/**
 * @description verify the JWT cookie + match it against the path's owner uuid. shared by
 *   every CRUD handler in this file so the same auth boundary is enforced everywhere.
 *   returns { ok: true, sub } on pass, or { ok: false, status, error, code } on fail.
 * @param {NextRequest} req
 * @param {string}      uuid - the owner uuid in the path (params.uuid)
 * @returns {Promise<auth_ok | auth_err>}
 */
async function verify_owner(req: NextRequest, uuid: string): Promise<auth_ok | auth_err> {

  // - per-IP rate limit before doing any JWT work. all rewards CUD handlers funnel through here, - \\
  // - so this single gate covers reward create / update / delete / activate / checkpoint CUD /    - \\
  // - credentials / blacklist / postbacks endpoints — no need to add 17 inline gates.              - \\
  const __ip = middleware.get_client_ip(req)
  const __rl = rate_limit.check_rate_limit(`rwd_crud:${__ip}`, __rl_api_public.window_ms, __rl_api_public.max)
  if (!__rl.allowed) return { ok: false, status: 429, error: 'Rate limit exceeded', code: 'RATE_LIMIT' }

  try {
    const context = await require_workspace_permission(req, req.method === 'GET' ? 'rewards_view' : 'rewards_manage')
    if (context.actor_id !== uuid) return { ok: false, status: 403, error: 'Forbidden', code: 'FORBIDDEN' }
    return { ok: true, sub: context.owner_id, context }
  } catch (error) {
    const status = typeof error === 'object' && error && 'status' in error ? Number(error.status) : 401
    return { ok: false, status, error: status === 403 ? 'Forbidden' : 'Unauthorized', code: status === 403 ? 'FORBIDDEN' : 'UNAUTHORIZED' }
  }

}

function __reward_in_scope(auth: auth_ok, reward: reward_row | null): reward is reward_row {
  return Boolean(
    reward &&
    reward.owner_id === auth.sub &&
    (auth.context.scope_type === 'account' || auth.context.project_ids.includes(reward.project_id)),
  )
}

function __project_in_scope(auth: auth_ok, project_id: string): boolean {
  return auth.context.scope_type === 'account' || auth.context.project_ids.includes(project_id)
}

function deny(a: auth_err): NextResponse {

  return NextResponse.json(models.err_response(a.error, a.code), { status: a.status })

}

// !!! VALIDATION SCHEMAS !!! \\

const __provider_enum = z.enum(__reward_provider_ids as readonly [reward_provider, ...reward_provider[]])

// - per-provider credential config shape. additionalProperties allowed for forward compat - \\
const __config_linkvertise = z.object({
  publisher_id      : z.string().min(1).optional(),
  anti_bypass_token : z.string().min(8),
}).passthrough()

const __config_workink = z.object({
  api_key   : z.string().min(1),
  single_use: z.boolean().optional().default(true),
}).passthrough()

const __config_lootlabs = z.object({
  api_token              : z.string().min(8),
  default_tier_id        : z.number().int().min(1).max(4).optional(),
  default_number_of_tasks: z.number().int().min(1).max(5).optional(),
}).passthrough()

// - permissive fallback for stub providers (Shrtfly / ShrinkEarn / etc.) — owner can save - \\
// - whatever the provider needs; verify_completion is stubbed so nothing's enforced yet.   - \\
const __config_other = z.record(z.string(), z.unknown())

function pick_config_schema(provider: reward_provider): z.ZodTypeAny {

  switch (provider) {
    case 'Linkvertise': return __config_linkvertise
    case 'Work.ink'   : return __config_workink
    case 'Lootlabs'   : return __config_lootlabs
    default           : return __config_other
  }

}

const __settings_schema = z.object({
  reward_duration       : z.number().int().min(60).max(60 * 60 * 24 * 30).optional(),   // - 1min .. 30d - \\
  allow_extend          : z.boolean().optional(),
  max_keys              : z.number().int().min(0).optional(),
  max_hours             : z.number().int().min(0).optional(),
  allow_forget          : z.boolean().optional(),
  block_vpn             : z.boolean().optional(),
  block_incognito       : z.boolean().optional(),
  block_adblock         : z.boolean().optional(),
  require_dc_oauth2     : z.boolean().optional(),
  require_discord_server: z.boolean().optional(),
  require_server_tag    : z.boolean().optional(),
  discord_server_id     : z.string().nullable().optional(),
  discord_server_invite : z.string().nullable().optional(),
  fingerprinting        : z.boolean().optional(),
  blocked_browsers      : z.array(z.string()).optional(),
  blocked_countries     : z.array(z.string()).optional(),
  cooldown              : z.number().int().min(0).optional(),
})

const __reward_create_body = z.object({
  project_id: z.string().uuid(),
  name      : z.string().min(1).max(80),
})

const __reward_update_body = z.object({
  name          : z.string().min(1).max(80).optional(),
  link          : z.string().optional(),
  target_project: z.object({ uuid: z.string().uuid() }).optional(),
  settings      : __settings_schema.optional(),
})

const __checkpoint_create_body = z.object({
  name          : z.string().min(1).max(80),
  // - url is optional + can be empty. the Demo provider doesn't need one (auto-redirects to    - \\
  // - /ads/callback), and real providers fail at build_redirect_url time with a clear error     - \\
  // - rather than at validation. blanket min(1) blocked legitimate Demo checkpoints.             - \\
  url           : z.string().default(''),
  provider      : __provider_enum,
  credential_id : z.string().uuid().optional(),
  anti_bypass   : z.boolean().optional().default(true),
  provider_token: z.string().min(1).max(512).nullable().optional(),
  provider_flags: z.record(z.string(), z.unknown()).optional(),
})

const __checkpoint_update_body = z.object({
  name          : z.string().min(1).max(80).optional(),
  url           : z.string().optional(),
  provider      : __provider_enum.optional(),
  credential_id : z.string().uuid().nullable().optional(),
  anti_bypass   : z.boolean().optional(),
  position      : z.number().int().min(1).optional(),
  provider_token: z.string().max(512).nullable().optional(),
  provider_flags: z.record(z.string(), z.unknown()).optional(),
})

const __reorder_body = z.object({
  checkpoint_ids: z.array(z.string().uuid()).min(1),
})

const __credential_create_body = z.object({
  provider : __provider_enum,
  label    : z.string().min(1).max(80),
  config   : z.record(z.string(), z.unknown()),
  is_active: z.boolean().optional().default(true),
})

const __credential_update_body = z.object({
  label    : z.string().min(1).max(80).optional(),
  config   : z.record(z.string(), z.unknown()).optional(),
  is_active: z.boolean().optional(),
})

const __blacklist_kind_enum: z.ZodType<reward_blacklist_kind> = z.enum(['visitor', 'ip', 'discord', 'asn'])

const __blacklist_create_body = z.object({
  kind      : __blacklist_kind_enum,
  value     : z.string().min(1).max(200),
  reason    : z.string().max(200).optional(),
  expires_at: z.string().datetime().optional(),
})

// !!! SLUG / TOKEN HELPERS !!! \\

/**
 * @description build a URL-safe slug from a free-form name, appending a short random
 *   suffix so two rewards with the same name don't collide.
 * @param {string} name
 * @returns {string}
 */
function build_slug(name: string): string {

  const base = name.toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-+|-+$)/g, '')
    .slice(0, 40) || 'reward'
  return `${base}-${generate_hex_token().slice(0, 8)}`

}

function unwrap_zod_err(e: unknown): string {

  if (e instanceof z.ZodError) {
    const first = e.errors[0]
    return `${first.path.join('.') || 'body'}: ${first.message}`
  }
  return 'Invalid body'

}

function clean_optional_text(v: string | null | undefined): string | null | undefined {

  if (v === undefined) return undefined
  if (v === null) return null
  const s = v.trim()
  return s.length > 0 ? s : null

}

function is_discord_reward_schema_error(e: unknown): boolean {

  const err = e as { message?: unknown; code?: unknown; details?: unknown; hint?: unknown }
  const msg = [
    err.message,
    err.code,
    err.details,
    err.hint,
    JSON.stringify(e),
  ].filter(Boolean).join(' ').toLowerCase()
  return (
    (msg.includes('require_discord_server')
      || msg.includes('require_server_tag')
      || msg.includes('discord_server_id')
      || msg.includes('discord_server_invite'))
    && (msg.includes('column')
      || msg.includes('schema cache')
      || msg.includes('pgrst204')
      || msg.includes('42703'))
  )

}

// !!! REWARDS COLLECTION !!! \\

/**
 * @description POST /api/v3/rewards/[uuid] — create a reward attached to a project. the public
 *   /ad-reward/<slug> link works immediately after creation; the active flag is no longer gated
 *   on visitor flow (see load_reward_or_404 in v3.rewards_public.controller.ts).
 * @param {NextRequest} req
 * @param {{ uuid: string }} params
 * @returns {Promise<NextResponse>}
 */
export async function handle_reward_create(req: NextRequest, params: { uuid: string }): Promise<NextResponse> {

  const auth = await verify_owner(req, params.uuid)
  if (!auth.ok) return deny(auth)

  // - plan-based checkpoint cap. cap=0 means reward feature is locked for the plan tier. - \\
  const acct = await account_registry.registry_by_uuid(auth.sub)
  if (plan_checkpoint_cap(acct?.plan ?? 'free') === 0) {
    return NextResponse.json(
      models.err_response('Your plan does not support ad rewards', 'UPGRADE_REQUIRED'),
      { status: 402 },
    )
  }

  let body: z.infer<typeof __reward_create_body>
  try { body = __reward_create_body.parse(await req.json()) }
  catch (e) { return NextResponse.json(models.err_response(unwrap_zod_err(e), 'BAD_REQUEST'), { status: 400 }) }

  // - verify the target project belongs to the caller - \\
  const proj = __project_in_scope(auth, body.project_id)
    ? await projects.project_by_id(body.project_id, auth.sub).catch(() => null)
    : null
  if (!proj) return NextResponse.json(models.err_response('Project not found', 'NOT_FOUND'), { status: 404 })

  const slug        = build_slug(body.name)
  // - PR-2 4-subdomain split: reward landing pages live on ads.luaegis.net, not the main app host. - \\
  // - middleware on luaegis.net rejects /ad-reward/* with a 404 (and a backward-compat 301 to       - \\
  // - ads.* for older stored rows). new rows must point at ads_url so the dashboard's displayed     - \\
  // - link matches the host the page actually serves on. ads_url is prod-required in lib/env.ts.    - \\
  const ads_url     = env.env.ads_url.replace(/\/+$/, '')
  const start_token = generate_hex_token()
  // - slug_token: opaque 32-hex used in the public API URLs (/api/v3/r/<slug_token>/*). hides    - \\
  // - the reward name from network-tab observers. random + unique per reward.                    - \\
  const slug_token  = generate_hex_token()

  const row = await rewards.reward_insert({
    owner_id   : auth.sub,
    project_id : body.project_id,
    script_id  : null,
    name       : body.name,
    slug,
    slug_token,
    link       : `${ads_url}/ad-reward/${slug}`,
    start_token,
    // - settings defaults are populated by the SQL DEFAULT clauses; we still need to     - \\
    // - declare them on the typed insert so the Omit<> shape is satisfied.                 - \\
    reward_duration_s      : 21600,
    allow_extend           : true,
    max_keys_per_day       : 0,
    max_hours_ceiling      : 0,
    allow_forget           : true,
    block_vpn              : true,
    block_incognito        : true,
    block_adblock          : true,                                   // - default ON: always-active adblock gate; owner can turn it OFF per reward if it hurts conversion - \\
    require_dc_oauth2      : false,
    require_discord_server : false,
    require_server_tag     : false,
    discord_server_id      : null,
    discord_server_invite  : null,
    fingerprinting         : false,
    blocked_browsers       : [],
    blocked_countries      : [],
    cooldown_s             : 3600,
  })

  // - only the owner-overview cache needs busting on create — the new reward has no visitor-flow - \\
  // - cache entries yet (no /r/<slug> hits, no /api/v3/rewards/<owner>/<id> detail seed).         - \\
  await rewards_overview_cache_invalidate(auth.sub)

  return NextResponse.json(
    models.ok_response(shape.shape_reward_item(row, [], { uuid: proj.id, name: proj.name })),
    { status: 201 },
  )

}

// !!! SINGLE REWARD !!! \\

/**
 * @description GET /api/v3/rewards/[uuid]/[reward_id] — full reward detail incl. checkpoints
 */
export async function handle_reward_get(
  req   : NextRequest,
  params: { uuid: string; reward_id: string },
): Promise<NextResponse> {

  const auth = await verify_owner(req, params.uuid)
  if (!auth.ok) return deny(auth)

  // !!! cache lookup · key includes owner uuid so cross-owner reads are gated by the auth above !!! \\
  const __cache_id = `${auth.sub}:${params.reward_id}`
  const __cached   = await __reward_detail_cache.get(__cache_id)
  if (__cached) {
    return NextResponse.json(models.ok_response(__cached))
  }

  const r = await rewards.reward_by_id(params.reward_id).catch(() => null)
  if (!__reward_in_scope(auth, r)) return NextResponse.json(models.err_response('Reward not found', 'NOT_FOUND'), { status: 404 })

  const [cps, proj, cp_stats] = await Promise.all([
    reward_checkpoints.checkpoints_by_reward(r.id),
    projects.project_by_id(r.project_id, auth.sub).catch(() => null),
    reward_checkpoints.checkpoint_stats_by_reward(r.id).catch(() => new Map<string, { completed: number; canceled: number; avg_time_s: number }>()),
  ])

  const __payload = shape.shape_reward_item(
    r, cps,
    proj ? { uuid: proj.id, name: proj.name } : { uuid: r.project_id, name: 'Unknown project' },
    cp_stats,
  )

  await __reward_detail_cache.seed(__cache_id, __payload)

  return NextResponse.json(models.ok_response(__payload))

}

/**
 * @description PUT /api/v3/rewards/[uuid]/[reward_id] — partial update
 */
export async function handle_reward_update(
  req   : NextRequest,
  params: { uuid: string; reward_id: string },
): Promise<NextResponse> {

  const auth = await verify_owner(req, params.uuid)
  if (!auth.ok) return deny(auth)

  const r = await rewards.reward_by_id(params.reward_id).catch(() => null)
  if (!__reward_in_scope(auth, r)) return NextResponse.json(models.err_response('Reward not found', 'NOT_FOUND'), { status: 404 })

  let body: z.infer<typeof __reward_update_body>
  try { body = __reward_update_body.parse(await req.json()) }
  catch (e) { return NextResponse.json(models.err_response(unwrap_zod_err(e), 'BAD_REQUEST'), { status: 400 }) }

  const patch: Parameters<typeof rewards.reward_update>[1] = {}
  if (body.name           !== undefined) patch.name       = body.name
  if (body.link           !== undefined) patch.link       = body.link
  if (body.target_project !== undefined) {
    const new_proj = __project_in_scope(auth, body.target_project.uuid)
      ? await projects.project_by_id(body.target_project.uuid, auth.sub).catch(() => null)
      : null
    if (!new_proj) return NextResponse.json(models.err_response('Target project not found', 'NOT_FOUND'), { status: 404 })
    patch.project_id = new_proj.id
  }

  if (body.settings) {
    const s = body.settings
    const __body_server_id     = clean_optional_text(s.discord_server_id)
    const __body_server_invite = clean_optional_text(s.discord_server_invite)
    const __next_server_id     = s.discord_server_id     !== undefined ? __body_server_id     : r.discord_server_id
    const __next_server_invite = s.discord_server_invite !== undefined ? __body_server_invite : r.discord_server_invite
    // - the server block (id + invite + connected guild) is required when EITHER requirement is on; - \\
    // - the tag requirement reuses the same connected server, since you can only wear a tag of a    - \\
    // - server you're in.                                                                            - \\
    const __next_server_member = s.require_discord_server ?? r.require_discord_server
    const __next_server_tag    = s.require_server_tag     ?? r.require_server_tag
    const __next_server_gate   = __next_server_member || __next_server_tag

    if (__next_server_gate) {
      if (!__next_server_id || !__discord_snowflake_re.test(__next_server_id)) {
        return NextResponse.json(models.err_response('Discord server ID is required', 'BAD_REQUEST'), { status: 400 })
      }
      if (!__next_server_invite || !__discord_invite_re.test(__next_server_invite)) {
        return NextResponse.json(models.err_response('Discord invite link is required', 'BAD_REQUEST'), { status: 400 })
      }
      const __guild = await bot_guild_config_get(__next_server_id).catch(() => null)
      if (!__guild || __guild.account_id !== auth.sub) {
        return NextResponse.json(
          models.err_response('Connect this Discord server in Discord Bot integrations first', 'DISCORD_SERVER_NOT_CONNECTED'),
          { status: 404 },
        )
      }
    }

    if (s.reward_duration        !== undefined) patch.reward_duration_s      = s.reward_duration
    if (s.allow_extend           !== undefined) patch.allow_extend           = s.allow_extend
    if (s.max_keys               !== undefined) patch.max_keys_per_day       = s.max_keys
    if (s.max_hours              !== undefined) patch.max_hours_ceiling      = s.max_hours
    if (s.allow_forget           !== undefined) patch.allow_forget           = s.allow_forget
    if (s.block_vpn              !== undefined) patch.block_vpn              = s.block_vpn
    if (s.block_incognito        !== undefined) patch.block_incognito        = s.block_incognito
    if (s.block_adblock          !== undefined) patch.block_adblock          = s.block_adblock
    if (s.require_dc_oauth2      !== undefined) patch.require_dc_oauth2      = s.require_dc_oauth2
    if (s.require_discord_server !== undefined) patch.require_discord_server = s.require_discord_server
    if (s.require_server_tag     !== undefined) patch.require_server_tag     = s.require_server_tag
    if (s.discord_server_id      !== undefined) patch.discord_server_id      = __body_server_id
    if (s.discord_server_invite  !== undefined) patch.discord_server_invite  = __body_server_invite
    if (s.fingerprinting         !== undefined) patch.fingerprinting         = s.fingerprinting
    if (s.blocked_browsers       !== undefined) patch.blocked_browsers       = s.blocked_browsers
    if (s.blocked_countries      !== undefined) patch.blocked_countries      = s.blocked_countries
    if (s.cooldown               !== undefined) patch.cooldown_s             = s.cooldown
    if (__next_server_gate) patch.require_dc_oauth2 = true
  }

  let updated: reward_row | null
  try {
    updated = await rewards.reward_update(r.id, patch)
  } catch (e) {
    if (is_discord_reward_schema_error(e)) {
      return NextResponse.json(
        models.err_response('Reward Discord server gate migration is not applied', 'MIGRATION_REQUIRED'),
        { status: 500 },
      )
    }
    return NextResponse.json(models.err_response('Update failed', 'INTERNAL'), { status: 500 })
  }
  if (!updated) return NextResponse.json(models.err_response('Update failed', 'INTERNAL'), { status: 500 })

  await __invalidate_reward_caches(auth.sub, updated)

  const [cps, proj, cp_stats] = await Promise.all([
    reward_checkpoints.checkpoints_by_reward(updated.id),
    projects.project_by_id(updated.project_id, auth.sub).catch(() => null),
    reward_checkpoints.checkpoint_stats_by_reward(updated.id).catch(() => new Map<string, { completed: number; canceled: number; avg_time_s: number }>()),
  ])

  return NextResponse.json(models.ok_response(shape.shape_reward_item(
    updated, cps,
    proj ? { uuid: proj.id, name: proj.name } : { uuid: updated.project_id, name: 'Unknown project' },
    cp_stats,
  )))

}

/**
 * @description DELETE /api/v3/rewards/[uuid]/[reward_id]
 */
export async function handle_reward_delete(
  req   : NextRequest,
  params: { uuid: string; reward_id: string },
): Promise<NextResponse> {

  const auth = await verify_owner(req, params.uuid)
  if (!auth.ok) return deny(auth)

  const r = await rewards.reward_by_id(params.reward_id).catch(() => null)
  if (!__reward_in_scope(auth, r)) return NextResponse.json(models.err_response('Reward not found', 'NOT_FOUND'), { status: 404 })

  await rewards.reward_delete(r.id)
  await __invalidate_reward_caches(auth.sub, r, { checkpoints: true })
  return NextResponse.json(models.msg_response('Reward deleted'))

}

/**
 * @description POST /api/v3/rewards/[uuid]/[reward_id]/activate — atomic switch
 */
export async function handle_reward_activate(
  req   : NextRequest,
  params: { uuid: string; reward_id: string },
): Promise<NextResponse> {

  const auth = await verify_owner(req, params.uuid)
  if (!auth.ok) return deny(auth)

  const r = await rewards.reward_by_id(params.reward_id).catch(() => null)
  if (!__reward_in_scope(auth, r)) return NextResponse.json(models.err_response('Reward not found', 'NOT_FOUND'), { status: 404 })

  const activated = await rewards.reward_activate(r.id)
  if (!activated) return NextResponse.json(models.err_response('Activate failed', 'INTERNAL'), { status: 500 })

  // - active flag drives visitor-flow gating (load_reward_or_404 returns 410 when active=false). - \\
  // - bust visitor + owner caches so the toggle is reflected on next request.                    - \\
  await __invalidate_reward_caches(auth.sub, activated)

  return NextResponse.json(models.msg_response('Reward activated'))

}

// !!! CHECKPOINTS !!! \\

/**
 * @description origin used to build /ads/callback/<...> URLs handed to ad providers (Lootlabs
 *   Anti-Bypass). PR-2 4-subdomain split: /ads/* lives on ads.luaegis.net, NOT the dashboard host.
 *   pre-split this read the request's own Host so a Lootlabs destination built on luaegis.net came
 *   out as luaegis.net/ads/callback/... — middleware rejects that with a 404. always returning
 *   env.env.ads_url keeps the callback URL on the right subdomain regardless of which host the
 *   owner was on when they saved the checkpoint. ads_url is prod-required in lib/env.ts.
 * @returns {string} origin with NO trailing slash
 */
function __public_origin(): string {

  return env.env.ads_url.replace(/\/+$/, '')

}

/**
 * @description for Lootlabs checkpoints with Basic Anti Bypass enabled (cp.anti_bypass=true),
 *   pre-encrypt the visitor-return URL via the URL-Encryptor API so visitor completion redirects
 *   back to OUR /ads/callback instead of whatever destination the owner set in the Lootlabs
 *   dashboard. result is stored in provider_flags.lootlabs_data and consumed by
 *   lootlabs.build_redirect_url at visit time. fails open: if the API call doesn't succeed, we
 *   strip lootlabs_data so the build_redirect_url path falls back to the dashboard destination.
 * @param {NextRequest} req                  the owner's save request — public origin derived from here
 * @param {string} provider                 reward provider id
 * @param {boolean} anti_bypass             cp.anti_bypass — Basic Anti Bypass toggle for Lootlabs
 * @param {string | null | undefined} token publisher's Lootlabs API token (from provider_token)
 * @param {string} reward_start_token       reward.start_token (first segment of /ads/callback)
 * @param {string} checkpoint_finish_token  checkpoint.finish_token (second segment)
 * @param {Record<string, unknown>} flags   existing provider_flags (preserved + extended)
 * @returns {Promise<Record<string, unknown>>}
 */
async function __maybe_encrypt_lootlabs_destination(
  provider              : string,
  anti_bypass            : boolean,
  token                 : string | null | undefined,
  reward_start_token    : string,
  checkpoint_finish_token: string,
  flags                  : Record<string, unknown>,
): Promise<Record<string, unknown>> {

  if (provider !== 'Lootlabs') return flags
  // - basic toggle off → strip any stale data token so build_redirect_url falls back cleanly. - \\
  if (!anti_bypass) {
    const { lootlabs_data: _, ...rest } = flags as Record<string, unknown> & { lootlabs_data?: unknown }
    return rest
  }
  if (!token || token.trim().length === 0) return flags

  const origin = __public_origin()
  try {
    new URL(origin)
  } catch {
    console.log(`[ - REWARDS - ] lootlabs: origin invalid (got "${origin}") — skipping destination encryption`)
    return flags
  }
  const destination = `${origin}/ads/callback/${reward_start_token}/${checkpoint_finish_token}`
  console.log(`[ - REWARDS - ] lootlabs: encrypting destination → ${destination}`)
  const encrypted   = await lootlabs_encrypt_destination(token, destination)
  if (!encrypted) return flags

  return { ...flags, lootlabs_data: encrypted }

}

// - GPL shortener API bases · keyed by reward_provider value. used to auto-create the locked     - \\
// - link at save time when the owner pasted an api token. absent provider = no auto-create.      - \\
const __gpl_api_base: Record<string, string> = {
  Shrtfly   : 'https://shrtfly.com/api',
  ShortJambo: 'https://shortjambo.com/api',
  'Cuty.io' : 'https://cuty.io/api',
  ShrinkEarn: 'https://shrinkearn.com/api',
}

// - providers whose verify_completion CANNOT run without a provider-side token. Linkvertise's    - \\
// - anti_bypassing API needs the publisher Anti-Bypass token; without it every callback fails    - \\
// - closed. Work.ink is absent on purpose — its proof rides the {TOKEN} placeholder in the       - \\
// - destination URL, so a blank api key is a valid setup there.                                   - \\
const __token_required_when_anti_bypass = new Set(['Linkvertise'])

/**
 * @description reject a locker url that does not belong to the provider it is filed under. the
 *   provider field decides how a completion is verified, so if the url could point anywhere then a
 *   trust-redirect provider becomes a free key: point it at something that bounces to our own
 *   callback and no provider is ever in the loop. providers with no known domain list are accepted.
 * @param {string}                    provider  resolved reward provider id
 * @param {string | null | undefined} url       resolved locker url
 * @returns {string | null}                     error message, or null when the url is acceptable
 */
function __provider_link_error(provider: string, url: string | null | undefined): string | null {

  const verdict = check_provider_link_host(provider, url ?? '')
  if (verdict.ok) return null

  if (verdict.reason === 'not_http') {
    return 'The link must be an http or https url'
  }
  if (verdict.reason === 'unparseable') {
    return 'The link is not a valid url'
  }
  return `This link is not on a ${provider} domain. Expected one of: ${verdict.expected.join(', ')}`

}

/**
 * @description reject the one checkpoint combination that is silently unusable: a provider whose
 *   completion check needs a provider-side token, anti_bypass on, and no token from either the
 *   inline field or a linked credential. left unchecked it saves fine and then hard-blocks every
 *   visitor at /ads/callback with "Verification failed" AFTER they already watched the ad.
 * @param {string}                    provider      resolved reward provider id
 * @param {boolean}                   anti_bypass   resolved anti_bypass toggle
 * @param {string | null | undefined} token         resolved provider_token
 * @param {string | null | undefined} credential_id resolved linked credential id
 * @returns {string | null}                         error message, or null when the combo is fine
 */
function __anti_bypass_token_error(
  provider     : string,
  anti_bypass  : boolean,
  token        : string | null | undefined,
  credential_id: string | null | undefined,
): string | null {

  if (!anti_bypass)                                   return null
  if (!__token_required_when_anti_bypass.has(provider)) return null
  if (token && token.trim().length > 0)               return null
  if (credential_id)                                  return null

  return `${provider} Anti-Bypass needs a provider token. Paste the Anti-Bypass token from your ${provider} publisher settings, or turn Anti-Bypass off.`

}

/**
 * @description for GPL shortener checkpoints (ShrtFly / ShortJambo / Cuty.io / ShrinkEarn), auto-
 *   create the locked short link whose destination is our /ads/callback URL when the owner pasted
 *   an api token. result is stored in provider_flags.gpl_short_url and consumed by the adapter's
 *   build_redirect_url. fails open: no token, unknown provider, or a failed API call → strip
 *   gpl_short_url so build_redirect_url falls back to the owner's manually-pasted cp.url.
 * @param {string} provider                 reward provider id
 * @param {string | null | undefined} token shortener api token (from provider_token)
 * @param {string} reward_start_token       reward.start_token (first /ads/callback segment)
 * @param {string} checkpoint_finish_token  checkpoint.finish_token (second segment)
 * @param {Record<string, unknown>} flags   existing provider_flags (preserved + extended)
 * @returns {Promise<Record<string, unknown>>}
 */
async function __maybe_create_shortener_link(
  provider              : string,
  token                 : string | null | undefined,
  reward_start_token    : string,
  checkpoint_finish_token: string,
  flags                  : Record<string, unknown>,
): Promise<Record<string, unknown>> {

  const api_base = __gpl_api_base[provider]
  if (!api_base) return flags

  // - no api token → manual-paste mode: strip any stale auto link so build_redirect_url uses cp.url. - \\
  if (!token || token.trim().length === 0) {
    const { gpl_short_url: _, ...rest } = flags as Record<string, unknown> & { gpl_short_url?: unknown }
    return rest
  }

  const origin = __public_origin()
  try {
    new URL(origin)
  } catch {
    console.log(`[ - REWARDS - ] ${provider}: origin invalid (got "${origin}") — skipping auto link`)
    return flags
  }
  const destination = `${origin}/ads/callback/${reward_start_token}/${checkpoint_finish_token}`
  const short       = await gpl_create_short_link(api_base, token.trim(), destination)
  if (!short) return flags

  return { ...flags, gpl_short_url: short }

}


/**
 * @description POST /api/v3/rewards/[uuid]/[reward_id]/checkpoints — append at next position
 */
export async function handle_checkpoint_create(
  req   : NextRequest,
  params: { uuid: string; reward_id: string },
): Promise<NextResponse> {

  const auth = await verify_owner(req, params.uuid)
  if (!auth.ok) return deny(auth)

  const r = await rewards.reward_by_id(params.reward_id).catch(() => null)
  if (!__reward_in_scope(auth, r)) return NextResponse.json(models.err_response('Reward not found', 'NOT_FOUND'), { status: 404 })

  // - plan-based checkpoint cap. cap=0 means feature locked (free); cap=Infinity for max. - \\
  const acct = await account_registry.registry_by_uuid(auth.sub)
  const cap  = plan_checkpoint_cap(acct?.plan ?? 'free')
  if (cap === 0) {
    return NextResponse.json(
      models.err_response('Your plan does not support ad rewards', 'UPGRADE_REQUIRED'),
      { status: 402 },
    )
  }
  const current_cp_count = await reward_checkpoints.checkpoint_count(r.id)
  if (current_cp_count >= cap) {
    return NextResponse.json(
      models.err_response(`Checkpoint limit reached (${cap}). Upgrade your plan to add more.`, 'UPGRADE_REQUIRED'),
      { status: 402 },
    )
  }

  let body: z.infer<typeof __checkpoint_create_body>
  try { body = __checkpoint_create_body.parse(await req.json()) }
  catch (e) { return NextResponse.json(models.err_response(unwrap_zod_err(e), 'BAD_REQUEST'), { status: 400 }) }

  // - if credential_id given, verify it belongs to the same owner + provider matches - \\
  if (body.credential_id) {
    const cred = await reward_credentials.credential_by_id(body.credential_id).catch(() => null)
    if (!cred || cred.owner_id !== auth.sub || cred.provider !== body.provider) {
      return NextResponse.json(models.err_response('Credential not valid for this provider', 'BAD_REQUEST'), { status: 400 })
    }
  }

  const token_err = __anti_bypass_token_error(body.provider, body.anti_bypass, body.provider_token, body.credential_id)
  if (token_err) return NextResponse.json(models.err_response(token_err, 'BAD_REQUEST'), { status: 400 })

  const link_err = __provider_link_error(body.provider, body.url)
  if (link_err) return NextResponse.json(models.err_response(link_err, 'BAD_REQUEST'), { status: 400 })

  const finish_token = generate_hex_token()
  let   flags        = await __maybe_encrypt_lootlabs_destination(
    body.provider,
    body.anti_bypass,
    body.provider_token,
    r.start_token,
    finish_token,
    body.provider_flags ?? {},
  )
  // - GPL shorteners: auto-create the locked link when an api token was pasted (no-op otherwise). - \\
  flags = await __maybe_create_shortener_link(
    body.provider,
    body.provider_token,
    r.start_token,
    finish_token,
    flags,
  )

  const cp = await reward_checkpoints.checkpoint_insert({
    reward_id     : r.id,
    name          : body.name,
    url           : body.url,
    provider      : body.provider,
    credential_id : body.credential_id ?? null,
    finish_token,
    anti_bypass   : body.anti_bypass,
    provider_token: body.provider_token ?? null,
    provider_flags: flags,
  })

  await __invalidate_reward_caches(auth.sub, r, { checkpoints: true })

  return NextResponse.json(models.ok_response(shape.shape_checkpoint(cp)), { status: 201 })

}

/**
 * @description PUT /api/v3/rewards/[uuid]/[reward_id]/checkpoints/[cp_id] — partial update
 */
export async function handle_checkpoint_update(
  req   : NextRequest,
  params: { uuid: string; reward_id: string; cp_id: string },
): Promise<NextResponse> {

  const auth = await verify_owner(req, params.uuid)
  if (!auth.ok) return deny(auth)

  const cp = await reward_checkpoints.checkpoint_by_id(params.cp_id).catch(() => null)
  if (!cp || cp.reward_id !== params.reward_id) {
    return NextResponse.json(models.err_response('Checkpoint not found', 'NOT_FOUND'), { status: 404 })
  }
  const r = await rewards.reward_by_id(cp.reward_id).catch(() => null)
  if (!__reward_in_scope(auth, r)) return NextResponse.json(models.err_response('Reward not found', 'NOT_FOUND'), { status: 404 })

  let body: z.infer<typeof __checkpoint_update_body>
  try { body = __checkpoint_update_body.parse(await req.json()) }
  catch (e) { return NextResponse.json(models.err_response(unwrap_zod_err(e), 'BAD_REQUEST'), { status: 400 }) }

  const patch: Parameters<typeof reward_checkpoints.checkpoint_update>[1] = {}
  if (body.name           !== undefined) patch.name           = body.name
  if (body.url            !== undefined) patch.url            = body.url
  if (body.provider       !== undefined) patch.provider       = body.provider
  if (body.credential_id  !== undefined) patch.credential_id  = body.credential_id
  if (body.anti_bypass    !== undefined) patch.anti_bypass    = body.anti_bypass
  if (body.position       !== undefined) patch.position       = body.position
  if (body.provider_token !== undefined) patch.provider_token = body.provider_token
  if (body.provider_flags !== undefined) patch.provider_flags = body.provider_flags

  // - re-encrypt the Lootlabs destination whenever the basic Anti Bypass toggle, api token,    - \\
  // - provider, or url changes. result merged into provider_flags so build_redirect_url picks it. - \\
  const next_provider   = patch.provider       ?? cp.provider
  const next_token      = patch.provider_token ?? cp.provider_token
  const next_anti_bypass = patch.anti_bypass    ?? cp.anti_bypass
  const next_flags      = patch.provider_flags ?? cp.provider_flags ?? {}

  // - guard the post-patch state, not the request body: clearing the token and leaving anti_bypass - \\
  // - on is the same broken combo as never pasting one. `??` above would mask an explicit null, so - \\
  // - resolve both fields from `undefined`-ness instead.                                            - \\
  const resolved_token      = body.provider_token !== undefined ? body.provider_token : cp.provider_token
  const resolved_credential = body.credential_id  !== undefined ? body.credential_id  : cp.credential_id
  const token_err           = __anti_bypass_token_error(next_provider, next_anti_bypass, resolved_token, resolved_credential)
  if (token_err) return NextResponse.json(models.err_response(token_err, 'BAD_REQUEST'), { status: 400 })

  // - guard the post-patch url, so switching provider without touching the url (or the reverse) is - \\
  // - checked as the combination the visitor will actually walk.                                    - \\
  const resolved_url = body.url !== undefined ? body.url : cp.url
  const link_err     = __provider_link_error(next_provider, resolved_url)
  if (link_err) return NextResponse.json(models.err_response(link_err, 'BAD_REQUEST'), { status: 400 })

  if (
    next_provider === 'Lootlabs' &&
    (
      body.provider_token !== undefined ||
      body.provider       !== undefined ||
      body.url            !== undefined ||
      body.anti_bypass    !== undefined
    )
  ) {
    patch.provider_flags = await __maybe_encrypt_lootlabs_destination(
      next_provider,
      next_anti_bypass,
      next_token,
      r.start_token,
      cp.finish_token,
      next_flags,
    )
  }

  // - GPL shorteners: re-create (or strip) the auto link when the api token, provider, or url    - \\
  // - changes. reads the freshest flags so it composes with the Lootlabs block above.            - \\
  if (
    __gpl_api_base[next_provider] &&
    (
      body.provider_token !== undefined ||
      body.provider       !== undefined ||
      body.url            !== undefined
    )
  ) {
    patch.provider_flags = await __maybe_create_shortener_link(
      next_provider,
      next_token,
      r.start_token,
      cp.finish_token,
      patch.provider_flags ?? cp.provider_flags ?? {},
    )
  }

  const updated = await reward_checkpoints.checkpoint_update(cp.id, patch)
  if (!updated) return NextResponse.json(models.err_response('Update failed', 'INTERNAL'), { status: 500 })

  await __invalidate_reward_caches(auth.sub, r, { checkpoints: true })

  return NextResponse.json(models.ok_response(shape.shape_checkpoint(updated)))

}

/**
 * @description DELETE /api/v3/rewards/[uuid]/[reward_id]/checkpoints/[cp_id]
 */
export async function handle_checkpoint_delete(
  req   : NextRequest,
  params: { uuid: string; reward_id: string; cp_id: string },
): Promise<NextResponse> {

  const auth = await verify_owner(req, params.uuid)
  if (!auth.ok) return deny(auth)

  const cp = await reward_checkpoints.checkpoint_by_id(params.cp_id).catch(() => null)
  if (!cp || cp.reward_id !== params.reward_id) {
    return NextResponse.json(models.err_response('Checkpoint not found', 'NOT_FOUND'), { status: 404 })
  }
  const r = await rewards.reward_by_id(cp.reward_id).catch(() => null)
  if (!__reward_in_scope(auth, r)) return NextResponse.json(models.err_response('Reward not found', 'NOT_FOUND'), { status: 404 })

  await reward_checkpoints.checkpoint_delete(cp.id)
  await __invalidate_reward_caches(auth.sub, r, { checkpoints: true })
  return NextResponse.json(models.msg_response('Checkpoint deleted'))

}

/**
 * @description POST /api/v3/rewards/[uuid]/[reward_id]/checkpoints/reorder — bulk reorder
 */
export async function handle_checkpoint_reorder(
  req   : NextRequest,
  params: { uuid: string; reward_id: string },
): Promise<NextResponse> {

  const auth = await verify_owner(req, params.uuid)
  if (!auth.ok) return deny(auth)

  const r = await rewards.reward_by_id(params.reward_id).catch(() => null)
  if (!__reward_in_scope(auth, r)) return NextResponse.json(models.err_response('Reward not found', 'NOT_FOUND'), { status: 404 })

  let body: z.infer<typeof __reorder_body>
  try { body = __reorder_body.parse(await req.json()) }
  catch (e) { return NextResponse.json(models.err_response(unwrap_zod_err(e), 'BAD_REQUEST'), { status: 400 }) }

  // - verify every id belongs to this reward - \\
  const existing = await reward_checkpoints.checkpoints_by_reward(r.id)
  const owned    = new Set(existing.map(c => c.id))
  for (const id of body.checkpoint_ids) {
    if (!owned.has(id)) return NextResponse.json(models.err_response('Checkpoint does not belong to reward', 'BAD_REQUEST'), { status: 400 })
  }
  if (body.checkpoint_ids.length !== existing.length) {
    return NextResponse.json(models.err_response('Reorder list must include every checkpoint', 'BAD_REQUEST'), { status: 400 })
  }

  await reward_checkpoints.checkpoint_reorder(body.checkpoint_ids)
  await __invalidate_reward_caches(auth.sub, r, { checkpoints: true })
  return NextResponse.json(models.msg_response('Checkpoints reordered'))

}

// !!! CREDENTIALS !!! \\

/**
 * @description GET /api/v3/rewards/[uuid]/credentials — list all credentials for the owner
 */
export async function handle_credentials_list(
  req   : NextRequest,
  params: { uuid: string },
): Promise<NextResponse> {

  const auth = await verify_owner(req, params.uuid)
  if (!auth.ok) return deny(auth)
  if (auth.context.scope_type !== 'account') return NextResponse.json(models.err_response('Account-wide scope is required', 'FORBIDDEN'), { status: 403 })

  const rows = await reward_credentials.credentials_by_owner(auth.sub).catch(() => [])
  return NextResponse.json(models.ok_response(rows.map(shape.shape_credential)))

}

/**
 * @description POST /api/v3/rewards/[uuid]/credentials
 */
export async function handle_credential_create(
  req   : NextRequest,
  params: { uuid: string },
): Promise<NextResponse> {

  const auth = await verify_owner(req, params.uuid)
  if (!auth.ok) return deny(auth)
  if (auth.context.scope_type !== 'account') return NextResponse.json(models.err_response('Account-wide scope is required', 'FORBIDDEN'), { status: 403 })

  let body: z.infer<typeof __credential_create_body>
  try { body = __credential_create_body.parse(await req.json()) }
  catch (e) { return NextResponse.json(models.err_response(unwrap_zod_err(e), 'BAD_REQUEST'), { status: 400 }) }

  // - run per-provider config validation - \\
  const schema = pick_config_schema(body.provider)
  try { schema.parse(body.config) }
  catch (e) { return NextResponse.json(models.err_response(unwrap_zod_err(e), 'BAD_REQUEST'), { status: 400 }) }

  const row = await reward_credentials.credential_insert({
    owner_id : auth.sub,
    provider : body.provider,
    label    : body.label,
    config   : body.config,
    is_active: body.is_active,
  })

  return NextResponse.json(models.ok_response(shape.shape_credential(row)), { status: 201 })

}

/**
 * @description PUT /api/v3/rewards/[uuid]/credentials/[cred_id]
 */
export async function handle_credential_update(
  req   : NextRequest,
  params: { uuid: string; cred_id: string },
): Promise<NextResponse> {

  const auth = await verify_owner(req, params.uuid)
  if (!auth.ok) return deny(auth)
  if (auth.context.scope_type !== 'account') return NextResponse.json(models.err_response('Account-wide scope is required', 'FORBIDDEN'), { status: 403 })

  const c = await reward_credentials.credential_by_id(params.cred_id).catch(() => null)
  if (!c || c.owner_id !== auth.sub) return NextResponse.json(models.err_response('Credential not found', 'NOT_FOUND'), { status: 404 })

  let body: z.infer<typeof __credential_update_body>
  try { body = __credential_update_body.parse(await req.json()) }
  catch (e) { return NextResponse.json(models.err_response(unwrap_zod_err(e), 'BAD_REQUEST'), { status: 400 }) }

  if (body.config) {
    const schema = pick_config_schema(c.provider)
    try { schema.parse(body.config) }
    catch (e) { return NextResponse.json(models.err_response(unwrap_zod_err(e), 'BAD_REQUEST'), { status: 400 }) }
  }

  const patch: Parameters<typeof reward_credentials.credential_update>[1] = {}
  if (body.label     !== undefined) patch.label     = body.label
  if (body.config    !== undefined) patch.config    = body.config
  if (body.is_active !== undefined) patch.is_active = body.is_active

  const updated = await reward_credentials.credential_update(c.id, patch)
  if (!updated) return NextResponse.json(models.err_response('Update failed', 'INTERNAL'), { status: 500 })

  // - visitor-flow caches the credential at `rwd:cred:<id>` (TTL 5min). bust on every config /  - \\
  // - label / is_active change so visitor reads pick up the new token / disabled state.          - \\
  await credential_cache_invalidate(c.id)

  return NextResponse.json(models.ok_response(shape.shape_credential(updated)))

}

/**
 * @description DELETE /api/v3/rewards/[uuid]/credentials/[cred_id] — refuse if referenced
 */
export async function handle_credential_delete(
  req   : NextRequest,
  params: { uuid: string; cred_id: string },
): Promise<NextResponse> {

  const auth = await verify_owner(req, params.uuid)
  if (!auth.ok) return deny(auth)
  if (auth.context.scope_type !== 'account') return NextResponse.json(models.err_response('Account-wide scope is required', 'FORBIDDEN'), { status: 403 })

  const c = await reward_credentials.credential_by_id(params.cred_id).catch(() => null)
  if (!c || c.owner_id !== auth.sub) return NextResponse.json(models.err_response('Credential not found', 'NOT_FOUND'), { status: 404 })

  const refs = await reward_checkpoints.checkpoint_count_by_credential(c.id)
  if (refs > 0) {
    return NextResponse.json(models.err_response(`Credential is used by ${refs} checkpoint(s)`, 'CONFLICT'), { status: 409 })
  }

  await reward_credentials.credential_delete(c.id)
  await credential_cache_invalidate(c.id)
  return NextResponse.json(models.msg_response('Credential deleted'))

}

// !!! BLACKLIST !!! \\

/**
 * @description GET /api/v3/rewards/[uuid]/[reward_id]/blacklist
 */
export async function handle_blacklist_list(
  req   : NextRequest,
  params: { uuid: string; reward_id: string },
): Promise<NextResponse> {

  const auth = await verify_owner(req, params.uuid)
  if (!auth.ok) return deny(auth)

  const r = await rewards.reward_by_id(params.reward_id).catch(() => null)
  if (!__reward_in_scope(auth, r)) return NextResponse.json(models.err_response('Reward not found', 'NOT_FOUND'), { status: 404 })

  const rows = await reward_blacklist.blacklist_by_reward(r.id).catch(() => [])
  return NextResponse.json(models.ok_response(rows.map(shape.shape_blacklist_entry)))

}

/**
 * @description POST /api/v3/rewards/[uuid]/[reward_id]/blacklist
 */
export async function handle_blacklist_create(
  req   : NextRequest,
  params: { uuid: string; reward_id: string },
): Promise<NextResponse> {

  const auth = await verify_owner(req, params.uuid)
  if (!auth.ok) return deny(auth)

  const r = await rewards.reward_by_id(params.reward_id).catch(() => null)
  if (!__reward_in_scope(auth, r)) return NextResponse.json(models.err_response('Reward not found', 'NOT_FOUND'), { status: 404 })

  let body: z.infer<typeof __blacklist_create_body>
  try { body = __blacklist_create_body.parse(await req.json()) }
  catch (e) { return NextResponse.json(models.err_response(unwrap_zod_err(e), 'BAD_REQUEST'), { status: 400 }) }

  const row = await reward_blacklist.blacklist_insert({
    reward_id : r.id,
    kind      : body.kind,
    value     : body.value,
    reason    : body.reason   ?? null,
    expires_at: body.expires_at ?? null,
  })

  // - visitor-flow caches blacklist membership at `rwd:bl:<reward_id>:<kind>` as a Redis SET     - \\
  // - (TTL 60s). bust just the kind we modified so the membership check picks up the new entry.   - \\
  await blacklist_cache_invalidate(r.id, body.kind)

  return NextResponse.json(models.ok_response(shape.shape_blacklist_entry(row)), { status: 201 })

}

/**
 * @description DELETE /api/v3/rewards/[uuid]/[reward_id]/blacklist/[id]
 */
export async function handle_blacklist_delete(
  req   : NextRequest,
  params: { uuid: string; reward_id: string; id: string },
): Promise<NextResponse> {

  const auth = await verify_owner(req, params.uuid)
  if (!auth.ok) return deny(auth)

  const r = await rewards.reward_by_id(params.reward_id).catch(() => null)
  if (!__reward_in_scope(auth, r)) return NextResponse.json(models.err_response('Reward not found', 'NOT_FOUND'), { status: 404 })

  await reward_blacklist.blacklist_delete(params.id)
  // - the row's `kind` isn't on params; cheaper to bust every kind than refetch the row first.   - \\
  await Promise.all(__blacklist_kinds.map(k => blacklist_cache_invalidate(r.id, k)))
  return NextResponse.json(models.msg_response('Blacklist entry removed'))

}

// !!! POSTBACK DIAGNOSTICS (P2.11) !!! \\

/**
 * @description GET /api/v3/rewards/[uuid]/postbacks — last N postbacks received for this owner.
 *   used by the Lootlabs panel in edit_checkpoint_modal to show "Last postback received: 2m ago".
 *   helps owners diagnose whether their postback URL is correctly pasted into Lootlabs.
 * @param {NextRequest} req
 * @param {{ uuid: string }} params
 * @returns {Promise<NextResponse>}
 */
export async function handle_postbacks_recent(
  req   : NextRequest,
  params: { uuid: string },
): Promise<NextResponse> {

  const auth = await verify_owner(req, params.uuid)
  if (!auth.ok) return deny(auth)
  if (auth.context.scope_type !== 'account') return NextResponse.json(models.err_response('Account-wide scope is required', 'FORBIDDEN'), { status: 403 })

  const rows = await reward_postbacks.postbacks_recent_by_owner(auth.sub, 20).catch(() => [])
  return NextResponse.json(models.ok_response({
    postbacks: rows.map(r => ({
      id           : r.id,
      provider     : r.provider,
      click_id     : r.click_id,
      consumed_at  : r.consumed_at,
      created_at   : r.created_at,
    })),
  }))

}

// !!! PROVIDER SELF-TEST !!! \\

/**
 * @description POST /api/v3/rewards/:uuid/:reward_id/checkpoints/:cp_id/selftest — run the provider's
 *   connection test with the checkpoint's saved credentials. read-only against our own data: it probes
 *   the third party with throwaway input and never mutates reward, click, or completion state. always
 *   answers 200 with a per-check breakdown so the dashboard can render partial results; a failing
 *   provider is data, not an HTTP error.
 * @param {NextRequest}                                        req
 * @param {{ uuid: string; reward_id: string; cp_id: string }} params
 * @returns {Promise<NextResponse>}
 */
export async function handle_checkpoint_selftest(
  req   : NextRequest,
  params: { uuid: string; reward_id: string; cp_id: string },
): Promise<NextResponse> {

  const auth = await verify_owner(req, params.uuid)
  if (!auth.ok) return deny(auth)

  // - tighter than the shared CRUD bucket: every call leaves our network. - \\
  const __ip = middleware.get_client_ip(req)
  const __rl = rate_limit.check_rate_limit(`rwd_selftest:${__ip}`, __rl_reward_selftest.window_ms, __rl_reward_selftest.max)
  if (!__rl.allowed) return NextResponse.json(models.err_response('Rate limit exceeded', 'RATE_LIMIT'), { status: 429 })

  const cp = await reward_checkpoints.checkpoint_by_id(params.cp_id).catch(() => null)
  if (!cp || cp.reward_id !== params.reward_id) {
    return NextResponse.json(models.err_response('Checkpoint not found', 'NOT_FOUND'), { status: 404 })
  }
  const r = await rewards.reward_by_id(cp.reward_id).catch(() => null)
  if (!__reward_in_scope(auth, r)) return NextResponse.json(models.err_response('Reward not found', 'NOT_FOUND'), { status: 404 })

  if (is_retired_provider(cp.provider)) {
    return NextResponse.json(models.ok_response({
      provider: cp.provider,
      ok      : false,
      checks  : [{
        id    : 'provider',
        label : 'Provider support',
        status: 'fail',
        detail: `${cp.provider} is no longer supported. Pick another provider for this checkpoint — visitors cannot complete it.`,
      }],
    }))
  }

  const adapter = get_provider_adapter(cp.provider)
  if (!adapter) {
    return NextResponse.json(models.ok_response({
      provider: cp.provider,
      ok      : false,
      checks  : [{ id: 'provider', label: 'Provider support', status: 'fail', detail: 'Unknown provider. Pick another provider for this checkpoint.' }],
    }))
  }
  if (!adapter.selftest) {
    return NextResponse.json(models.ok_response({
      provider: cp.provider,
      ok      : true,
      checks  : [{ id: 'provider', label: 'Provider support', status: 'warn', detail: 'This provider has nothing that can be tested from our side.' }],
    }))
  }

  const cred   = cp.credential_id
    ? await reward_credentials.credential_by_id(cp.credential_id).catch(() => null)
    : null
  // - mirror the shape the visitor flow builds so the test exercises the same credentials a real - \\
  // - callback would use. an inline token maps onto all three provider key names, exactly like    - \\
  // - resolve_provider_config does in the public controller.                                       - \\
  const token  = (cp.provider_token ?? '').trim()
  const config: Record<string, unknown> = {
    ...(cred?.config ?? {}),
    ...(token.length > 0 ? { anti_bypass_token: token, api_key: token, api_token: token } : {}),
    ...(cp.provider_flags ?? {}),
    owner_id          : r.owner_id,
    reward_start_token: r.start_token,
  }

  const result = await adapter.selftest(cp, config).catch(e => ({
    ok    : false,
    checks: [{ id: 'provider', label: 'Provider support', status: 'fail' as const, detail: `The test could not run: ${(e as Error).message}` }],
  }))

  return NextResponse.json(models.ok_response({ provider: cp.provider, ok: result.ok, checks: result.checks }))

}

// !!! BYPASS-SIGNAL SUMMARY !!! \\

/**
 * @description GET /api/v3/rewards/:uuid/:reward_id/signals — per-probe block counts for the last
 *   24 hours. gives the owner the one number that matters after the defense moved to enforce: how
 *   many visitors it actually stopped, and which probe stopped them. read-only.
 * @param {NextRequest}                        req
 * @param {{ uuid: string; reward_id: string }} params
 * @returns {Promise<NextResponse>}
 */
export async function handle_reward_signals(
  req   : NextRequest,
  params: { uuid: string; reward_id: string },
): Promise<NextResponse> {

  const auth = await verify_owner(req, params.uuid)
  if (!auth.ok) return deny(auth)

  const r = await rewards.reward_by_id(params.reward_id).catch(() => null)
  if (!__reward_in_scope(auth, r)) return NextResponse.json(models.err_response('Reward not found', 'NOT_FOUND'), { status: 404 })

  const summary = await reward_signal_log.signal_log_summary(r.id, 24)
    .catch(() => ({ window_hours: 24, rows: 0, blocked: 0, probes: [] }))

  // - block_rate is over rows that reached the probe evaluator, not over all traffic — a clean     - \\
  // - visitor never writes a row. a high rate means the probes are firing on real people OR a farm  - \\
  // - is hammering this reward; either way it is the signal that deserves the owner's attention.    - \\
  const block_rate = summary.rows > 0 ? summary.blocked / summary.rows : 0

  return NextResponse.json(models.ok_response({
    window_hours: summary.window_hours,
    flagged     : summary.rows,
    blocked     : summary.blocked,
    block_rate  : Math.round(block_rate * 1000) / 1000,
    probes      : summary.probes,
  }))

}
