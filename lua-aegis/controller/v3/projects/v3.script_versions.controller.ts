import { NextRequest, NextResponse }   from 'next/server'
import * as jose                       from 'jose'
import * as rate_limit                 from '@core/security/rateLimit'
import * as middleware                 from '@core/security/requestGuard'
import * as models                     from '@/models'
import { __rl_api_public,
         __rl_ver_restore,
         __auth_uuid_re }             from '@/lib/constants'
import * as env                        from '@/lib/env'
import * as projects                   from '@core/database/dal/projects'
import * as versions_dal               from '@core/database/dal/script_versions'
import { restore_version }             from '@core/scripts/versioning'
import { invalidate_bootstrap_cache }  from '@/controller/v4/v4.loader_serve.controller'
import type { script_version_item }    from '@/models'

// - script versioning controller — dashboard "Version History" surface. cookie-session auth + CSRF   - \\
// - (enforced by middleware on the POST). every read/restore is owner-scoped; restore is 4-way scoped - \\
// - down to the version row so it can never act on another tenant's snapshot (IDOR guard).            - \\

// - shared session verify helper (mirrors the one in v3.script_manage.controller). - \\
async function verify_session(req: NextRequest): Promise<string | null> {

  const token = req.cookies.get('__atmc__sess__')?.value
  if (!token) return null

  try {
    const secret      = new TextEncoder().encode(env.req_secret('JWT_SECRET', 'dev-secret-change-me'))
    const { payload } = await jose.jwtVerify(token, secret, { algorithms: ['HS256'] })
    return payload.sub as string
  } catch {
    return null
  }

}

// - shared gate for both version endpoints: session + uuid shape + project ownership + script-in-    - \\
// - project. resolves the ids or returns a ready error response.                                     - \\
async function __authorize_script(
  req         : NextRequest,
  project_uuid: string,
  script_uuid : string,
  hdrs        : Record<string, string>,
): Promise<{ ok: true; owner_id: string; project_id: string } | { ok: false; res: NextResponse }> {

  const owner_id = await verify_session(req)
  if (!owner_id) {
    return { ok: false, res: NextResponse.json(models.err_response('Unauthorized', 'UNAUTHORIZED'), { status: 401, headers: hdrs }) }
  }

  if (!__auth_uuid_re.test(project_uuid) || !__auth_uuid_re.test(script_uuid)) {
    return { ok: false, res: NextResponse.json(models.err_response('Bad request', 'BAD_REQUEST'), { status: 400, headers: hdrs }) }
  }

  // - ownership: project_by_id is owner-scoped (id + owner_id WHERE). - \\
  const project = await projects.project_by_id(project_uuid, owner_id).catch(() => null)
  if (!project) {
    return { ok: false, res: NextResponse.json(models.err_response('Project not found', 'NOT_FOUND'), { status: 404, headers: hdrs }) }
  }

  // - script must belong to THIS project (defense-in-depth vs a cross-project script_uuid). - \\
  const script = await projects.script_by_id(script_uuid).catch(() => null)
  if (!script || script.project_id !== project.id) {
    return { ok: false, res: NextResponse.json(models.err_response('Script not found', 'NOT_FOUND'), { status: 404, headers: hdrs }) }
  }

  return { ok: true, owner_id, project_id: project.id }

}

/**
 * @description GET /api/v3/projects/:project_uuid/scripts/:script_uuid/versions
 *   list the script's saved version snapshots, newest-first. owner-scoped.
 * @param {NextRequest} req
 * @param {{ project_uuid: string; script_uuid: string }} params
 * @returns {Promise<NextResponse>} 200 { versions } | 400 | 401 | 404 | 429 | 500
 */
export async function handle_list_versions(
  req   : NextRequest,
  params: { project_uuid: string; script_uuid: string },
): Promise<NextResponse> {

  const ip   = middleware.get_client_ip(req)
  const rl   = rate_limit.check_rate_limit(`versions_list:${ip}`, __rl_api_public.window_ms, __rl_api_public.max)
  const hdrs = rate_limit.rate_limit_headers(__rl_api_public.max, rl.remaining, rl.reset_ms)

  if (!rl.allowed) {
    return NextResponse.json(models.err_response('Rate limit exceeded', 'RATE_LIMIT'), { status: 429, headers: hdrs })
  }

  const gate = await __authorize_script(req, params.project_uuid, params.script_uuid, hdrs)
  if (!gate.ok) return gate.res

  let rows: Awaited<ReturnType<typeof versions_dal.versions_list>>
  try {
    rows = await versions_dal.versions_list(params.script_uuid, gate.project_id)
  } catch {
    return NextResponse.json(models.err_response('Internal server error', 'INTERNAL'), { status: 500, headers: hdrs })
  }

  // - newest-first; the first row (highest version_seq) is the live/current artifact. only display- - \\
  // - safe fields are projected — obf_build / weave internals never leave the server.                - \\
  const versions: script_version_item[] = rows.map((r, i) => ({
    id         : r.id,
    version_seq: r.version_seq,
    size_bytes : r.obf_size,
    created_at : r.created_at,
    is_current : i === 0,
  }))

  return NextResponse.json(models.ok_response({ versions }), { headers: hdrs })

}

/**
 * @description POST /api/v3/projects/:project_uuid/scripts/:script_uuid/versions/:version_id/restore
 *   restore a past version — re-publish its obfuscated blob as the current artifact. append-only: a
 *   fresh snapshot of the restored state is recorded so redo stays possible. NO re-obfuscation (no
 *   quota cost), and the raw source is never touched.
 * @param {NextRequest} req
 * @param {{ project_uuid: string; script_uuid: string; version_id: string }} params
 * @returns {Promise<NextResponse>} 200 | 400 | 401 | 404 | 429 | 500
 */
export async function handle_restore_version(
  req   : NextRequest,
  params: { project_uuid: string; script_uuid: string; version_id: string },
): Promise<NextResponse> {

  const ip   = middleware.get_client_ip(req)
  const rl   = rate_limit.check_rate_limit(`version_restore:${ip}`, __rl_ver_restore.window_ms, __rl_ver_restore.max)
  const hdrs = rate_limit.rate_limit_headers(__rl_ver_restore.max, rl.remaining, rl.reset_ms)

  if (!rl.allowed) {
    return NextResponse.json(models.err_response('Rate limit exceeded', 'RATE_LIMIT'), { status: 429, headers: hdrs })
  }

  const { project_uuid, script_uuid, version_id } = params

  // - validate the version_id shape before any DB / R2 work. - \\
  if (!__auth_uuid_re.test(version_id)) {
    return NextResponse.json(models.err_response('Bad request', 'BAD_REQUEST'), { status: 400, headers: hdrs })
  }

  const gate = await __authorize_script(req, project_uuid, script_uuid, hdrs)
  if (!gate.ok) return gate.res

  // - 4-way scoped fetch: the version must belong to (script, project, owner) — else a 404. - \\
  let version: Awaited<ReturnType<typeof versions_dal.version_by_id>>
  try {
    version = await versions_dal.version_by_id(version_id, script_uuid, gate.project_id, gate.owner_id)
  } catch {
    return NextResponse.json(models.err_response('Internal server error', 'INTERNAL'), { status: 500, headers: hdrs })
  }
  if (!version) {
    return NextResponse.json(models.err_response('Version not found', 'NOT_FOUND'), { status: 404, headers: hdrs })
  }

  try {
    await restore_version({ owner_id: gate.owner_id, project_id: gate.project_id, script_id: script_uuid, version })
  } catch (e) {
    console.error('[ - RESTORE VERSION - ] failed:', (e as Error).message)
    return NextResponse.json(models.err_response('Failed to restore version', 'INTERNAL'), { status: 500, headers: hdrs })
  }

  // - active artifact changed → bust the loader bootstrap cache so the restored version serves now. - \\
  invalidate_bootstrap_cache(script_uuid)

  return NextResponse.json(models.msg_response('Version restored'), { headers: hdrs })

}
