import { NextRequest, NextResponse }      from 'next/server'
import { accept_either_auth }             from '@core/security/accept_either_auth'
import { get_supabase }                   from '@core/database/supabase'
import * as projects                      from '@core/database/dal/projects'
import * as models                        from '@/models'

// - GET /api/v3/projects/{uuid}/audit?limit=&before=                                                - \\
// - v1 surfaces the `activity` table (exec events only — that's all that's persisted today). a       - \\
// -  proper audit_log table for non-exec security events (whitelist / unwhitelist / shutdown / etc.)  - \\
// -  is TODO; @core/logger/audit.audit_log currently console.logs and never persists. when that lands  - \\
// -  this controller should read from both tables and merge by timestamp.                              - \\

interface __activity_row {
  id        : string
  kind      : string
  project_id: string | null
  script_id : string | null
  user_id   : string | null
  hwid_hash : string | null
  ip_hash   : string | null
  place_id  : string | null
  executor  : string | null
  region    : string | null
  device    : string | null
  metadata  : Record<string, unknown> | null
  created_at: string
}

/**
 * @description GET /api/v3/projects/:project_uuid/audit?limit=&before=
 *   read project-scoped activity log (exec events). pagination via `before` (ISO timestamp).
 * @param {NextRequest} req
 * @param {{ project_uuid: string }} params
 * @returns {Promise<NextResponse>}
 */
export async function handle_project_audit(

  req   : NextRequest,
  params: { project_uuid: string },

): Promise<NextResponse> {

  const gate = await accept_either_auth(req, 'project_audit', { permission: 'audit_view', project_id: params.project_uuid })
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
  const __limit  = Math.min(Math.max(parseInt(__url.searchParams.get('limit') ?? '50', 10) || 50, 1), 500)
  const __before = __url.searchParams.get('before') ?? null

  let __q = get_supabase()
    .from('activity')
    .select('id,kind,project_id,script_id,user_id,hwid_hash,ip_hash,place_id,executor,region,device,metadata,created_at')
    .eq('project_id', project.id)
    .order('created_at', { ascending: false })
    .limit(__limit)

  if (__before) __q = __q.lt('created_at', __before)

  const { data, error } = await __q

  if (error) {
    console.log('[ - PROJECT_AUDIT - ]', error.message)
    return NextResponse.json(models.err_response('Failed to load audit log', 'INTERNAL'), { status: 500, headers: hdrs })
  }

  const __rows = (data as __activity_row[] | null) ?? []
  let __reset_q = get_supabase()
    .from('execution_resets')
    .select('id,actor_id,scope_type,project_id,script_id,affected_project_count,affected_script_count,affected_user_count,reset_at')
    .eq('owner_id', account_id)
    .or(`scope_type.eq.workspace,project_id.eq.${project.id}`)
    .order('reset_at', { ascending: false })
    .limit(__limit)

  if (__before) __reset_q = __reset_q.lt('reset_at', __before)
  const { data: reset_rows, error: reset_error } = await __reset_q
  if (reset_error) console.log('[ - PROJECT_AUDIT - ] reset boundary query failed:', reset_error.message)

  const __reset_events: __activity_row[] = (reset_rows ?? []).map(reset => ({
    id        : reset.id as string,
    kind      : 'execution_reset',
    project_id: reset.project_id as string | null,
    script_id : reset.script_id as string | null,
    user_id   : null,
    hwid_hash : null,
    ip_hash   : null,
    place_id  : null,
    executor  : null,
    region    : null,
    device    : null,
    metadata  : {
      actor_id             : reset.actor_id,
      scope_type           : reset.scope_type,
      affected_projects    : reset.affected_project_count,
      affected_scripts     : reset.affected_script_count,
      affected_users       : reset.affected_user_count,
    },
    created_at: reset.reset_at as string,
  }))

  const __events = [...__rows, ...__reset_events]
    .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime())
    .slice(0, __limit)

  return NextResponse.json(
    // - v1: exec events only (activity table). audit_log table for non-exec events is TODO. - \\
    models.ok_response({
      project_id  : project.id,
      events      : __events,
      next_before : __events.length === __limit ? __events[__events.length - 1].created_at : null,
    }),
    { status: 200, headers: hdrs },
  )

}
