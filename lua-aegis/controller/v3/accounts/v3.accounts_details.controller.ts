import { NextRequest, NextResponse }      from 'next/server'
import * as rate_limit                    from '@core/security/rateLimit'
import * as middleware                    from '@core/security/requestGuard'
import * as models                        from '@/models'
import { __rl_api_public }               from '@/lib/constants'
import * as account_registry             from '@core/database/dal/account_registry'
import * as projects                      from '@core/database/dal/projects'
import { weave_enabled, weave_local_uw_enabled } from '@core/loader/weave_flag'
import * as analytics_dal                 from '@core/database/dal/analytics'
import * as users_dal                     from '@core/database/dal/users'
import { sessions_active_counts_by_project_ids, sessions_active_counts_by_script } from '@core/database/dal/sessions'
import { unused_count_by_owner,
         unused_count_by_project }       from '@core/database/dal/unused_keys'
import { account_details_cache_get,
         account_details_cache_seed }    from '@core/cache/account_details_cache'
import { __default_settings }            from '@/models/db'
import type { account_details_response } from '@/models'
import { mint_api_key_for }              from '@/controller/v3/developers/v3.developers_apikey.controller'
import { resolve_workspace_context,
         workspace_has_permission }      from '@core/security/workspace_access'
import { workspace_error_response }      from '@/controller/v3/workspaces/v3.workspace_helpers'

/**
 * @description GET /api/v3/accounts/:account_uuid/details — full account snapshot:
 *   account info + all projects + all scripts + analytics overview, in one request
 * @param {NextRequest} req
 * @param {{ account_uuid: string }} params
 * @returns {NextResponse} 200 account_details_response | 401 | 403 | 404 | 429
 */
export async function handle_accounts_details(req: NextRequest, params: { account_uuid: string }): Promise<NextResponse> {

  const ip   = middleware.get_client_ip(req)
  const rl   = rate_limit.check_rate_limit(`account_details:${ip}`, __rl_api_public.window_ms, __rl_api_public.max)
  const hdrs = rate_limit.rate_limit_headers(__rl_api_public.max, rl.remaining, rl.reset_ms)

  if (!rl.allowed) {
    return NextResponse.json(models.err_response('Rate limit exceeded', 'RATE_LIMIT'), { status: 429, headers: hdrs })
  }

  let context
  try {
    context = await resolve_workspace_context(req)
  } catch (error) {
    return workspace_error_response(error, hdrs)
  }

  const { account_uuid } = params

  // - only the account owner may view their own details - \\
  if (context.actor_id !== account_uuid) {
    return NextResponse.json(models.err_response('Forbidden', 'FORBIDDEN'), { status: 403, headers: hdrs })
  }

  // - `?ignore=` accepts a CSV of blocks to skip:                                                 - \\
  // -   analytics  · skips the heavy analytics rollup + user-count aggregations (used by /scripts)  - \\
  // -   projects   · skips the projects_by_owner fetch entirely (used by /settings layout which     - \\
  // -                only reads `account` fields and never iterates projects / scripts)              - \\
  // - 'minimal' mode (both flags set) is the cheapest — one account_registry lookup, nothing else.   - \\
  const __ignore_set    = new Set(
    (new URL(req.url).searchParams.get('ignore') ?? '')
      .split(',')
      .map(s => s.trim().toLowerCase())
      .filter(Boolean),
  )
  const __personal_only  = __ignore_set.has('analytics') && __ignore_set.has('projects')
  const __target_owner   = __personal_only ? context.actor_id : context.owner_id
  const __can_projects   = context.is_owner || workspace_has_permission(context, 'projects_view')
  const __can_analytics  = context.is_owner || workspace_has_permission(context, 'analytics_view')
  const __skip_analytics = __ignore_set.has('analytics') || (!__personal_only && !__can_analytics)
  const __skip_projects  = __ignore_set.has('projects')  || (!__personal_only && !__can_projects)
  const __cache_mode: 'full' | 'lite' | 'no-projects' | 'minimal' = __skip_analytics
    ? (__skip_projects ? 'minimal'     : 'lite')
    : (__skip_projects ? 'no-projects' : 'full')

  // - always re-mint api_key_raw outside the cache so rotation is reflected immediately (within a - \\
  // - few seconds, not the cache TTL). mint_api_key_for is idempotent on existing keys.            - \\
  let __api_key_raw = ''
  try {
    if (__target_owner === context.actor_id) {
      const api_key_state = await mint_api_key_for(__target_owner)
      __api_key_raw       = api_key_state.raw
    }
  } catch {
    // - silently leave empty; key will be accessible via POST /api/v3/developers/apikey - \\
  }

  // !!! cache hit · response was assembled previously (within last 60s) for the same mode !!! \\
  const __cache_allowed = __personal_only || (context.is_owner && context.scope_type === 'account')
  const __cached = __cache_allowed ? await account_details_cache_get(__target_owner, __cache_mode) : null
  if (__cached) {
    const __resp = __cached as account_details_response
    // - inject fresh api_key (cache stores empty string in account_id slot) - \\
    __resp.account = { ...__resp.account, account_id: __api_key_raw }
    return NextResponse.json(models.ok_response(__resp), { headers: hdrs })
  }

  // !!! cache miss · build fresh from PG + analytics rollup + user counts !!! \\
  const account = await account_registry.registry_by_uuid(__target_owner)
  if (!account) {
    return NextResponse.json(models.err_response('Account not found', 'NOT_FOUND'), { status: 404, headers: hdrs })
  }

  let rows: Awaited<ReturnType<typeof projects.projects_by_owner>> = []
  let analytics: Awaited<ReturnType<typeof analytics_dal.analytics_for_owner>> | null = null

  if (!__skip_projects) {
    try {
      rows = (await projects.projects_by_owner(__target_owner))
        .filter(row => context.scope_type === 'account' || context.project_ids.includes(row.id))
    } catch (err) {
      console.error('[ - ACCOUNTS DETAILS - ] projects_by_owner failed:', err)
      return NextResponse.json(
        models.err_response('Failed to fetch projects', 'SERVER_ERROR'),
        { status: 500, headers: hdrs },
      )
    }
  }

  if (!__skip_analytics) {
    try {
      analytics = await analytics_dal.analytics_for_owner(
        __target_owner,
        context.scope_type === 'projects' ? context.project_ids : undefined,
      )
    } catch {
      analytics = {
        total_exec         : 0,
        active_today       : 0,
        exec_chart         : [],
        script_chart       : [],
        daily_chart        : [],
        top_games          : [],
        platform_pie       : [],
        executor_pie       : [],
        top_region         : [],
        hourly_exec_chart  : [],
        hourly_script_chart: [],
        hourly_daily_chart : [],
      }
    }
  }

  // - aggregate user counts across all owner's projects (active + banned, plus yesterday snapshots) - \\
  let user_counts = { active: 0, banned: 0, active_yesterday: 0, banned_yesterday: 0 }
  if (!__skip_analytics) {
    try {
      const __pids = rows.map(r => r.id)
      user_counts  = await users_dal.users_count_by_status_in_projects(__pids)
    } catch (err) {
      console.error('[ - ACCOUNTS DETAILS - ] user counts failed:', err)
    }
  }

  // - usage counters for the dashboard "X of Y" cards. compute once here so the UI doesn't need     - \\
  // - separate roundtrips per stat. active_keys = claimed users + unused keys (same definition the  - \\
  // - try_consume_keys gate uses); scripts/projects counted via projects DAL helpers. all fail-soft   - \\
  // - to 0 so a count outage doesn't break the page.                                                  - \\
  let active_keys_count = 0
  let scripts_count     = 0
  let projects_count    = rows.length
  try {
    const __project_ids = rows.map(row => row.id)
    const [__users_n, __unused_n] = context.scope_type === 'projects'
      ? await Promise.all([
          Promise.all(__project_ids.map(project_id => users_dal.users_count_for_project(project_id))).then(counts => counts.reduce((sum, count) => sum + count, 0)),
          Promise.all(__project_ids.map(unused_count_by_project)).then(counts => counts.reduce((sum, count) => sum + count, 0)),
        ])
      : await Promise.all([
          users_dal.users_count_by_owner(__target_owner),
          unused_count_by_owner(__target_owner),
        ])
    active_keys_count = __users_n + __unused_n
  } catch (err) {
    console.error('[ - ACCOUNTS DETAILS - ] active_keys count failed:', err)
  }
  try {
    scripts_count = (rows ?? []).reduce((n, r) => n + (r.scripts ?? []).filter(s => s.status === 'active').length, 0)
  } catch { /* fail-soft */ }

  // - per-project live session counts. one bulk query → JS group so we don't N+1 the DB. fail-soft to    - \\
  // - empty map (chip falls back to 0) so a session-table hiccup never breaks the projects render path.  - \\
  let __active_session_counts: Map<string, number> = new Map()
  try {
    __active_session_counts = await sessions_active_counts_by_project_ids(rows.map(r => r.id))
  } catch (err) {
    console.error('[ - ACCOUNTS DETAILS - ] active session counts failed:', err)
  }

  // - per-script live session counts (which scripts currently hold active sessions). same bulk read, - \\
  // - grouped by script_id. fail-soft so a session-table hiccup never breaks the projects render.     - \\
  let __active_script_counts: Map<string, number> = new Map()
  try {
    __active_script_counts = await sessions_active_counts_by_script(rows.map(r => r.id))
  } catch (err) {
    console.error('[ - ACCOUNTS DETAILS - ] active script session counts failed:', err)
  }

  const project_list = rows.map(row => {
    const s = row.settings ?? __default_settings
    return {
      uuid           : row.id,
      name           : row.name,
      desc           : row.description ?? '',
      created_at_unx : Math.floor(new Date(row.created_at).getTime() / 1000),
      active_sessions: __active_session_counts.get(row.id) ?? 0,
      // - webhook URLs intentionally OMITTED from this aggregate per the API v3 redesign spec —    -\\
      // -  fetch via GET /api/v3/projects/{uuid}/webhooks. carving them out of /accounts/details     -\\
      // -  prevents bot tokens / sensitive callback URLs from leaking through dashboard snapshots.    -\\
      settings      : {
        instance_limit        : s.instance_limit         ?? 10,
        rbx_account_limit     : s.rbx_account_limit      ?? 10,
        hwid_reset_cd         : s.hwid_reset_cd_h        ?? 24,
        allow_hwid_reset      : s.allow_hwid_reset       ?? true,
        allow_hwid_cloned_keys: s.allow_hwid_cloned_keys ?? false,
        allow_multiple_keys   : s.allow_multiple_keys    ?? false,
        hwidless              : s.hwidless               ?? false,
      },
      scripts: (row.scripts ?? []).map(sc => ({
        uuid                : sc.id,
        name                : sc.name,
        version             : sc.version,
        freeforall          : sc.ffa_mode,
        devconsoles         : sc.dev_consoles,
        heartbeat           : sc.heartbeat,
        fastmode            : sc.fast_mode,
        script_enabled      : sc.status === 'active',
        hardened            : (sc.obf_format ?? 1) >= 2,
        // - flag "Need Update" only when re-obfuscating NOW would actually harden the artifact.     - \\
        // - gate each requirement by its OWN live flag — else a freshly-woven script (weave on,      - \\
        // - local-uw canary off) is wrongly flagged with no way for the user to clear it.            - \\
        needs_update        : (weave_enabled() && !(sc.obf_weave ?? false)) || (weave_local_uw_enabled() && !(sc.weave_local_uw ?? false)),
        last_edit_un        : Math.floor(new Date(sc.updated_at).getTime() / 1000),
        created_at_unx      : Math.floor(new Date(sc.created_at).getTime() / 1000),
        auto_security_update: sc.auto_sec_update,
        active_sessions     : __active_script_counts.get(sc.id) ?? 0,
      })),
    }
  })

  // - build response WITHOUT api_key_raw — that field is re-injected after cache lookup, so the     - \\
  // - cached payload never contains a credential. cache hit path re-mints + injects.                 - \\
  const __response_for_cache: account_details_response = {
    account: {
      uuid            : account.uuid,
      email           : __target_owner === context.actor_id ? account.email ?? '' : '',
      reg_discord_id  : __target_owner === context.actor_id ? account.discord_id ?? '' : '',
      plan            : account.plan,
      reg_date_unix   : account.reg_date_unix,
      expiry_date_unix: __target_owner === context.actor_id ? account.expiry_date_unix : 0,
      server_region   : account.server_region,
      account_id      : '',                              // - intentionally empty in cache · injected per-request - \\
      // - monthly obfuscation quota (migration 078). dashboard /scripts page computes remaining as     - \\
      // - cap - obf_count when obf_period matches current UTC month; otherwise displays full cap        - \\
      // - (period rolls over on the first consume of the new month). nullable for pre-quota account     - \\
      // - rows (legacy data, won't ever be observed in prod after migration 078 backfill).               - \\
      obf_count        : account.obf_count  ?? 0,
      obf_period       : account.obf_period ?? null,
      // - live counters for the dashboard "X of Y" cards on /scripts (active_keys + scripts +         - \\
      // - projects). visitor count stays in analytics.stats.registered (already wired in rewards UI).  - \\
      active_keys_count: active_keys_count,
      scripts_count    : scripts_count,
      projects_count   : projects_count,
    },
    projects : project_list as unknown as account_details_response['projects'],
    // - analytics is omitted entirely when ?ignore=analytics; the type cast preserves the response   - \\
    // -  shape contract while letting callers (e.g. /scripts page) skip the heavy rollup query path.  - \\
    analytics: __skip_analytics
      ? (undefined as unknown as account_details_response['analytics'])
      : ({
          stats: {
            t_exc                     : analytics?.total_exec   ?? 0,
            t_user                    : user_counts.active,
            t_execution_today         : analytics?.active_today ?? 0,
            t_cracker_banned          : user_counts.banned,
            t_user_yesterday          : user_counts.active_yesterday,
            t_cracker_banned_yesterday: user_counts.banned_yesterday,
          },
          execution_chart    : analytics?.exec_chart          ?? [],
          script_chart       : analytics?.script_chart        ?? [],
          top_executors      : {},
          daily_chart        : analytics?.daily_chart         ?? [],
          platform_pie       : analytics?.platform_pie        ?? [],
          executor_pie       : analytics?.executor_pie        ?? [],
          top_region         : analytics?.top_region          ?? [],
          top_games          : analytics?.top_games           ?? [],
          hourly_exec_chart  : analytics?.hourly_exec_chart   ?? [],
          hourly_script_chart: analytics?.hourly_script_chart ?? [],
          hourly_daily_chart : analytics?.hourly_daily_chart  ?? [],
        } as unknown as account_details_response['analytics']),
  }

  // !!! seed cache with credential-free payload, then inject the fresh raw key for THIS response !!! \\
  if (__cache_allowed) await account_details_cache_seed(__target_owner, __cache_mode, __response_for_cache)

  const response: account_details_response = {
    ...__response_for_cache,
    account: { ...__response_for_cache.account, account_id: __api_key_raw },
  }

  return NextResponse.json(models.ok_response(response), { headers: hdrs })

}
