import { NextRequest, NextResponse }      from 'next/server'
import { accept_either_auth }             from '@core/security/accept_either_auth'
import * as projects                      from '@core/database/dal/projects'
import * as analytics_dal                 from '@core/database/dal/analytics'
import * as models                        from '@/models'
import { make_endpoint_cache }            from '@core/cache/_simple_endpoint_cache'

// - cache the OWNER-WIDE analytics overview (analytics_for_owner returns owner-scope data, not       - \\
// - project-scope per the comment above). per-period slicing happens post-cache so one Redis key      - \\
// - serves 24h/7d/30d for the same owner. cache by owner_id only (project_id is just an access gate). - \\
const __project_analytics_cache = make_endpoint_cache('projects:analytics:owner', 60)

// - GET /api/v3/projects/{uuid}/analytics?period=24h|7d|30d                                          - \\
// - bot-facing project analytics surface. v1 reuses analytics_for_owner (which already aggregates    - \\
// -  per-script and per-project) and trims the response shape to what's most useful via the API:      - \\
// -    exec_chart / script_chart, top_games, by-region, platform_pie, executor_pie, summary stats.    - \\
// - the underlying DAL is owner-scoped, not project-scoped — caller specifies a project but the       - \\
// -  charts reflect activity across the owner's account. document this caveat in the skill.           - \\
// -  if per-project precision becomes important, a new analytics_for_project DAL is the next step.     - \\

/**
 * @description GET /api/v3/projects/:project_uuid/analytics?period=24h|7d|30d
 * @param {NextRequest} req
 * @param {{ project_uuid: string }} params
 * @returns {Promise<NextResponse>}
 */
export async function handle_project_analytics(

  req   : NextRequest,
  params: { project_uuid: string },

): Promise<NextResponse> {

  const gate = await accept_either_auth(req, 'project_analytics', { permission: 'analytics_view', project_id: params.project_uuid })
  if (!gate.ok) return gate.response
  const { account_id, hdrs } = gate

  const project = await projects.project_by_id(params.project_uuid, account_id).catch(() => null)
  if (!project) {
    return NextResponse.json(
      models.err_response('Project not found', 'NOT_FOUND'),
      { status: 404, headers: hdrs },
    )
  }

  const __url    = new URL(req.url)
  const __period = (__url.searchParams.get('period') ?? '7d').toLowerCase()
  if (!['24h', '7d', '30d'].includes(__period)) {
    return NextResponse.json(
      models.err_response('period must be one of: 24h, 7d, 30d', 'VALIDATION'),
      { status: 422, headers: hdrs },
    )
  }

  // !!! cache lookup for the owner-wide overview blob !!! \\
  let __overview: analytics_dal.analytics_overview_result
  const __can_cache = gate.via === 'bearer' || gate.workspace?.scope_type === 'account'
  const __cached_ov = __can_cache ? await __project_analytics_cache.get(account_id) : null
  if (__cached_ov) {
    __overview = __cached_ov as analytics_dal.analytics_overview_result
  } else {
    try {
      __overview = await analytics_dal.analytics_for_owner(account_id, gate.workspace?.scope_type === 'projects' ? gate.workspace.project_ids : undefined)
    } catch (e) {
      console.log('[ - PROJECT_ANALYTICS - ]', (e as Error).message)
      return NextResponse.json(models.err_response('Failed to load analytics', 'INTERNAL'), { status: 500, headers: hdrs })
    }
    if (__can_cache) await __project_analytics_cache.seed(account_id, __overview)
  }

  // - period slicing for daily/exec charts (matches dashboard convention) -\\
  const __slice = (arr: unknown[]): unknown[] => {
    if (__period === '24h') return arr  // - hourly chart used at the dashboard for 24h - \\
    const __n = __period === '7d' ? 7 : 30
    return arr.slice(-__n)
  }

  const __response = {
    period     : __period,
    project_id : project.id,
    summary    : {
      total_exec  : __overview.total_exec,
      active_today: __overview.active_today,
    },
    exec_chart        : __period === '24h' ? __overview.hourly_exec_chart   : __slice(__overview.exec_chart),
    script_chart      : __period === '24h' ? __overview.hourly_script_chart : __slice(__overview.script_chart),
    daily_chart       : __period === '24h' ? __overview.hourly_daily_chart  : __slice(__overview.daily_chart),
    top_games         : __overview.top_games,
    platform_pie      : __overview.platform_pie,
    executor_pie      : __overview.executor_pie,
    top_region        : __overview.top_region,
  }

  return NextResponse.json(models.ok_response(__response), { status: 200, headers: hdrs })

}
