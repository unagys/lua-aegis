import { NextRequest, NextResponse }  from 'next/server'
import * as rate_limit                from '@core/security/rateLimit'
import * as middleware                from '@core/security/requestGuard'
import * as models                    from '@/models'
import * as audit                     from '@core/logger/audit'
import { __rl_api_public,
         __auth_uuid_re }            from '@/lib/constants'
import * as projects                  from '@core/database/dal/projects'
import * as account_registry          from '@core/database/dal/account_registry'
import { plan_allows_ffa }            from '@/lib/plan_limits'
import * as plan_enforcement          from '@core/security/plan_enforcement'
import * as versioning                from '@core/scripts/versioning'
import * as sessions_dal              from '@core/database/dal/sessions'
import * as active_session_policy     from '@core/security/active_session_policy'
import * as active_session_terminal   from '@core/security/active_session_terminal'
import * as versions_dal              from '@core/database/dal/script_versions'
import * as outbound                  from '@core/database/dal/outbound_messages'
import * as r2                        from '@core/storage/r2'
import { z }                          from 'zod'
import { script_cache_invalidate }    from '@core/cache/script_cache'
import { account_details_cache_invalidate } from '@core/cache/account_details_cache'
import { wrap_script_static }        from '@core/loader/wrap_script'
import { weave_source, make_sentinel } from '@core/loader/weave'
import { weave_enabled, weave_local_uw_enabled, weave_required, __weave_required_reject_message } from '@core/loader/weave_flag'
import { derive_weave_key }          from '@core/crypto/derive_key'
import { extract_preinit }           from '@core/loader/preinit_extract'
import { randomBytes }               from 'node:crypto'
import { obfuscate_and_store,
         obfuscate_error_response }   from '@core/loader/luraph'
import { invalidate_bootstrap_cache } from '@/controller/v4/v4.loader_serve.controller'
import type { project_script_item }  from '@/models'
import { require_project_permission } from '@core/security/workspace_access'
import { workspace_error_response }   from '@/controller/v3/workspaces/v3.workspace_helpers'
import { record_workspace_activity }  from '@core/database/dal/workspace_activity'
import { send_source_upload_dm }       from '@core/integrations/source_upload_dm'
import * as env                       from '@/lib/env'

// - map db script_row to project_script_item UI model - \\
function _to_script_item(row: any, project_uuid_raw: string): project_script_item {

  return {
    id             : row.id,
    project_id     : row.project_id,
    name           : row.name,
    status         : row.status as project_script_item['status'],
    version        : row.version,
    uuid           : row.id,
    updated_at     : new Date(row.updated_at).toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }),
    created_at     : new Date(row.created_at).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }),
    ffa_mode       : row.ffa_mode       ?? false,
    dev_consoles   : row.dev_consoles   ?? false,
    heartbeat      : row.heartbeat      ?? true,
    fast_mode      : row.fast_mode      ?? false,
    auto_sec_update: row.auto_sec_update ?? false,
    project_uuid_raw,
  } as project_script_item & { project_uuid_raw: string }

}

async function __dispatch_script_inactive(

  script_id : string,
  project_id: string,

): Promise<void> {

  try {
    if (active_session_policy.get_active_session_policy_mode() !== 'on') {
      await sessions_dal.sessions_force_expire_by_script(
        script_id,
        project_id,
        Math.floor(Date.now() / 1000) - 1,
      )
      return
    }
    const [__targets] = await Promise.all([
      sessions_dal.sessions_policy_targets_by_script(script_id, project_id),
      sessions_dal.sessions_force_expire_by_script(
        script_id,
        project_id,
        Math.floor(Date.now() / 1000) - 1,
        'v8',
      ),
    ])
    await active_session_terminal.dispatch_active_session_terminal({
      project_id,
      policy : active_session_policy.administrative_active_session_policy('script_inactive'),
      targets: __targets,
    })
  } catch (error) {
    console.log('[ - SCRIPT_MANAGE - ] active-session sweep failed:', (error as Error).message)
    audit.audit_log({
      event   : 'anomaly.detected',
      metadata: {
        result    : 'script_inactive_active_session_sweep_failed',
        script_id,
        project_id,
      },
    })
  }

}

/**
 * @description DELETE /api/v3/projects/:project_uuid/scripts/:script_uuid
 *   delete a single script owned by the authed user
 * @param {NextRequest} req
 * @param {{ project_uuid: string; script_uuid: string }} params
 * @returns {NextResponse} 200 | 401 | 404 | 429 | 500
 */
export async function handle_delete_script(
  req   : NextRequest,
  params: { project_uuid: string; script_uuid: string },
): Promise<NextResponse> {

  const ip   = middleware.get_client_ip(req)
  const rl   = rate_limit.check_rate_limit(`script_delete:${ip}`, __rl_api_public.window_ms, __rl_api_public.max)
  const hdrs = rate_limit.rate_limit_headers(__rl_api_public.max, rl.remaining, rl.reset_ms)

  if (!rl.allowed) {
    return NextResponse.json(models.err_response('Rate limit exceeded', 'RATE_LIMIT'), { status: 429, headers: hdrs })
  }

  const { project_uuid, script_uuid } = params
  let access
  try {
    access = await require_project_permission(req, project_uuid, 'scripts_manage')
  } catch (error) {
    return workspace_error_response(error, hdrs)
  }
  const owner_id = access.context.owner_id

  // - defense-in-depth: validate UUID shape BEFORE building any R2 key. R2 delete is .catch(()=>{}) - \\
  // - so even a Postgres UUID validation reject still ran the unconstrained R2 delete on a path the - \\
  // - attacker controlled (URL-encoded slashes etc). today the DAL gate catches it; this regex      - \\
  // - precheck is the second barrier so a future refactor can't reintroduce the path-traversal hazard. - \\
  if (!__auth_uuid_re.test(script_uuid) || !__auth_uuid_re.test(project_uuid)) {
    return NextResponse.json(models.err_response('Bad request', 'BAD_REQUEST'), { status: 400, headers: hdrs })
  }

  // - verify project ownership - \\
  const project = access.project

  // - captured inside the try for the post-delete activity log (hoisted so it survives the block). - \\
  let __deleted_script_name: string | null = null

  try {
    // - DAL returns silently if the script doesn't exist for this project (tenant pre-flight        - \\
    // - inside script_delete). only run the R2 delete AFTER we've confirmed the row was ours by      - \\
    // - re-checking the script existed under (id, project_id) — otherwise an attacker could pass a   - \\
    // - victim's UUID and (if R2 path validation ever weakens) trigger blob deletion.                  - \\
    const __was_present = await projects.script_by_id(script_uuid).catch(() => null)
    if (__was_present && __was_present.project_id === project.id) __deleted_script_name = __was_present.name ?? null
    // - capture version-snapshot blob keys BEFORE the delete (rows cascade via FK) so the orphaned   - \\
    // - R2 blobs can be purged afterwards. only for a script that actually belongs to this project.   - \\
    const __version_blobs = (__was_present && __was_present.project_id === project.id)
      ? await versions_dal.versions_paths_for_script(script_uuid, project.id).catch(() => [] as string[])
      : []
    if (__was_present && __was_present.project_id === project.id) {
      await projects.script_set_status(script_uuid, project.id, 'inactive')
      invalidate_bootstrap_cache(script_uuid)
      await script_cache_invalidate(script_uuid)
      await __dispatch_script_inactive(script_uuid, project.id)
    }
    await projects.script_delete(script_uuid, project.id)
    if (__was_present && __was_present.project_id === project.id) {
      // - obfuscated-only model: the served blob is the only one that exists; also try the legacy raw - \\
      // - key for older scripts. both .catch no-op when the object is absent.                          - \\
      await r2.delete_script_file(`scripts/${project.id}/${script_uuid}.lua`).catch(() => {})
      await r2.delete_script_file(`scripts/obfuscated/${project.id}/${script_uuid}.lua`).catch(() => {})
    }
    for (const __key of __version_blobs) {
      await r2.delete_script_file(__key).catch(() => {})
    }
    // - drop the cached loader bootstrap so a deleted script stops serving its stale loader at once - \\
    invalidate_bootstrap_cache(script_uuid)
    await Promise.all([
      script_cache_invalidate(script_uuid),
      account_details_cache_invalidate(owner_id),
    ])
  } catch {
    return NextResponse.json(models.err_response('Failed to delete script', 'INTERNAL'), { status: 500, headers: hdrs })
  }

  // - log collaborator mutations for the team-activity feed (owner actions are the common case → skipped). - \\
  if (!access.context.is_owner) {
    record_workspace_activity({
      owner_id    : owner_id,
      actor_id    : access.context.actor_id,
      action      : 'script.deleted',
      target_type : 'script',
      target_label: __deleted_script_name,
      metadata    : { script_id: script_uuid, project_id: project.id },
    })
  }

  return NextResponse.json(models.ok_response({ deleted: true }), { headers: hdrs })

}

/**
 * @description PATCH /api/v3/projects/:project_uuid/scripts/:script_uuid
 *   update script settings (ffa_mode, dev_consoles, heartbeat, fast_mode, auto_sec_update)
 *   and optionally replace the script file (multipart/form-data).
 *   also accepts status-only JSON for toggle compatibility.
 *   name is immutable — rename is not allowed.
 * @param {NextRequest} req  - multipart/form-data with JSON "settings" field, or JSON body
 * @param {{ project_uuid: string; script_uuid: string }} params
 * @returns {NextResponse} 200 { script: project_script_item } | 400 | 401 | 404 | 429 | 500
 */
export async function handle_patch_script(
  req   : NextRequest,
  params: { project_uuid: string; script_uuid: string },
): Promise<NextResponse> {

  const ip   = middleware.get_client_ip(req)
  const rl   = rate_limit.check_rate_limit(`script_patch:${ip}`, __rl_api_public.window_ms, __rl_api_public.max)
  const hdrs = rate_limit.rate_limit_headers(__rl_api_public.max, rl.remaining, rl.reset_ms)

  if (!rl.allowed) {
    return NextResponse.json(models.err_response('Rate limit exceeded', 'RATE_LIMIT'), { status: 429, headers: hdrs })
  }

  const { project_uuid, script_uuid } = params
  let access
  try {
    access = await require_project_permission(req, project_uuid, 'scripts_manage')
  } catch (error) {
    return workspace_error_response(error, hdrs)
  }
  const owner_id = access.context.owner_id

  // - verify project ownership - \\
  const project = access.project

  const ct = req.headers.get('content-type') ?? ''

  // - status-only toggle (used by script table switch) - \\
  if (ct.includes('application/json')) {
    let body: { status?: string }
    try {
      body = await req.json()
    } catch {
      return NextResponse.json(models.err_response('Invalid JSON body', 'BAD_REQUEST'), { status: 400, headers: hdrs })
    }

    const { status } = body

    if (status !== 'active' && status !== 'inactive') {
      return NextResponse.json(models.err_response('status must be active or inactive', 'BAD_REQUEST'), { status: 400, headers: hdrs })
    }

    let row: Awaited<ReturnType<typeof projects.script_set_status>>
    try {
      row = await projects.script_set_status(script_uuid, project.id, status)
    } catch {
      return NextResponse.json(models.err_response('Failed to update script', 'INTERNAL'), { status: 500, headers: hdrs })
    }
    // - active/inactive change gates loader serving — bust the bootstrap cache so it takes effect now - \\
    invalidate_bootstrap_cache(script_uuid)
    await Promise.all([
      script_cache_invalidate(script_uuid),
      account_details_cache_invalidate(owner_id),
    ])
    if (status === 'inactive') {
      await __dispatch_script_inactive(script_uuid, project.id)
    }

    const script = _to_script_item(row, project_uuid)
    return NextResponse.json(models.ok_response({ script }), { headers: hdrs })
  }

  // - full edit: multipart/form-data — settings JSON + optional file - \\
  let form: FormData
  try {
    form = await req.formData()
  } catch {
    return NextResponse.json(models.err_response('Invalid form data', 'BAD_REQUEST'), { status: 400, headers: hdrs })
  }

  let settings: {
    ffa_mode?      : boolean
    dev_consoles?  : boolean
    heartbeat?     : boolean
    fast_mode?     : boolean
    auto_sec_update?: boolean
  }
  try {
    const raw = form.get('settings')
    settings  = raw ? JSON.parse(String(raw)) : {}
  } catch {
    return NextResponse.json(models.err_response('Invalid settings JSON', 'BAD_REQUEST'), { status: 400, headers: hdrs })
  }

  const patch: Partial<Pick<Awaited<ReturnType<typeof projects.script_update>>, 'ffa_mode' | 'dev_consoles' | 'heartbeat' | 'fast_mode' | 'preinit_code'>> = {}
  if (typeof settings.ffa_mode     === 'boolean') patch.ffa_mode     = settings.ffa_mode
  if (typeof settings.dev_consoles === 'boolean') patch.dev_consoles = settings.dev_consoles
  if (typeof settings.heartbeat    === 'boolean') patch.heartbeat    = settings.heartbeat
  if (typeof settings.fast_mode    === 'boolean') patch.fast_mode    = settings.fast_mode

  // - LGS_INIT pre-init: set only when a NEW file is uploaded (below). null = no file → leave the stored - \\
  // - preinit untouched. a file with no LGS_INIT correctly clears it to '' (the new source is the truth). - \\
  let __preinit_code: string | null = null

  // - FFA mode is gated by plan (Pro and above). reject true-writes for ineligible plans; allow      - \\
  // - false-writes on any plan so downgraded users can clear the flag.                                 - \\
  if (patch.ffa_mode === true) {
    const acct = await account_registry.registry_by_uuid(owner_id)
    if (!plan_allows_ffa(acct?.plan ?? 'free')) {
      return NextResponse.json(
        models.err_response('FFA mode requires a Pro plan or higher', 'UPGRADE_REQUIRED'),
        { status: 402, headers: hdrs },
      )
    }
  }

  // - tenant pre-flight: confirm script_uuid actually belongs to this project. without this an     - \\
  // - attacker who owns project A could PATCH /api/v3/projects/<A>/scripts/<VICTIM_SCRIPT> and     - \\
  // - cross-tenant-overwrite the victim's wrap_artifacts (DAL filter catches it too — this is      - \\
  // - belt-and-suspenders so we don't even spend an R2 upload + Luraph job on a non-owned target).  - \\
  let __script_check: Awaited<ReturnType<typeof projects.script_by_id>>
  try {
    __script_check = await projects.script_by_id(script_uuid)
  } catch {
    return NextResponse.json(models.err_response('Internal server error', 'INTERNAL'), { status: 500, headers: hdrs })
  }
  if (!__script_check || __script_check.project_id !== project.id) {
    return NextResponse.json(models.err_response('Script not found', 'NOT_FOUND'), { status: 404, headers: hdrs })
  }

  // - upload new script file if provided. wrap-once: wrap + validate FIRST before touching R2.     - \\
  // - on validation failure → 422 with diagnostics; the existing wrapped blob stays intact so       - \\
  // - delivery keeps working.                                                                        - \\
  // - track whether a NEW obfuscated artifact was published, so we snapshot a version only then. - \\
  let __did_reobf       = false
  let __source_dm_source: { source: Buffer; filename: string } | null = null
  const file_entry = form.get('file')
  if (file_entry && file_entry instanceof Blob) {
    const __original_source = Buffer.from(await file_entry.arrayBuffer())
    const __original_name   = typeof (file_entry as File).name === 'string'
      ? (file_entry as File).name
      : 'source.lua'
    let raw_buf        = __original_source
    __source_dm_source = { source: __original_source, filename: __original_name }

    if (raw_buf.length > 0) {

      if (raw_buf[0] === 0x1B) {
        return NextResponse.json(
          models.err_response('Lua bytecode is not supported. Upload plain-text .lua source.', 'BAD_REQUEST'),
          { status: 400, headers: hdrs },
        )
      }

      let raw_text = raw_buf.toString('utf-8')
      if (raw_text.charCodeAt(0) === 0xFEFF) {
        raw_text = raw_text.slice(1)
        raw_buf  = Buffer.from(raw_text, 'utf-8')
      }

      if (raw_text.trim().length === 0) {
        return NextResponse.json(models.err_response('Empty script cannot be uploaded.', 'BAD_REQUEST'), { status: 400, headers: hdrs })
      }

      // - LGS_INIT: pull the pre-init block off the TOP before weave/wrap. invalid macro → 400. set here - \\
      // - (file upload), so a settings-only PATCH never clobbers the stored preinit.                      - \\
      {
        const __pi = await extract_preinit(raw_text)
        if ('error' in __pi) {
          return NextResponse.json(models.err_response(__pi.error, 'BAD_REQUEST'), { status: 400, headers: hdrs })
        }
        __preinit_code = __pi.preinit_code
        raw_text       = __pi.stripped_source
        raw_buf        = Buffer.from(raw_text, 'utf-8')
      }

      // - constant-weave (C1.a): weave the source's string literals + bake a sentinel before wrapping - \\
      // - when LUA_AEGIS_WEAVE is on. un-parseable (Luau) → left un-woven (obf_weave=false → badge).    - \\
      let __src_to_wrap = raw_text
      let __obf_weave   = false
      let __weave_id: string | null = null
      let __sentinel: { salt: string; ct: string; plaintext: string } | undefined
      if (weave_enabled()) {
        const __wid = randomBytes(16).toString('hex')
        const __W   = derive_weave_key(__wid, env.req_secret_strict('BOOTSTRAP_SECRET', 'lua-aegis-dev-bootstrap'))
        const __wv  = await weave_source(raw_text, __W)
        if (__wv.did_weave) {
          __src_to_wrap = __wv.woven
          __obf_weave   = true
          __weave_id    = __wid
          __sentinel    = make_sentinel(__W)
        } else if (weave_required()) {
          // - force-weave (fail-closed): source can't be woven → refuse the re-obfuscate so the       - \\
          // - existing (already-running) artifact stays untouched and NO un-woven artifact replaces   - \\
          // - it. reject BEFORE wrap + BEFORE try_consume_obfuscation so no quota is spent. the        - \\
          // - script keeps serving its current version; only THIS update is blocked. reason logged.    - \\
          console.log('[ - PATCH SCRIPT - ] weave_required reject:', __wv.reason)
          return NextResponse.json(models.err_response(__weave_required_reject_message, 'HARDENING_REQUIRED'), { status: 422, headers: hdrs })
        }
      }

      let wrapped_text: string
      try {
        ({ wrapped: wrapped_text } = wrap_script_static(__src_to_wrap, __sentinel))
      } catch (e) {
        console.log('[ - PATCH SCRIPT - ] wrap_script_static threw:', (e as Error).message)
        return NextResponse.json(models.err_response('Failed to wrap script', 'INTERNAL'), { status: 500, headers: hdrs })
      }

      // - OBFUSCATED-ONLY: re-wrap → re-obfuscate synchronously and overwrite the obfuscated blob     - \\
      // - (deterministic R2 key, so success atomically replaces the prior version). raw + wrapped are - \\
      // - never uploaded. fail-closed: if luraph fails we keep the EXISTING obfuscated artifact (the   - \\
      // - script keeps running its previous version) and return an error — never store plaintext.      - \\
      // - per-plan monthly obfuscation cap. consume a slot before re-obfuscating; nothing is persisted - \\
      // - yet (the DB update happens below), so a rejection just returns without rollback.              - \\
      if (!await plan_enforcement.try_consume_obfuscation(owner_id)) {
        return plan_enforcement.plan_limit_response('Monthly obfuscation limit reached for your plan. Upgrade or wait for the reset.', hdrs)
      }
      const __obf = await obfuscate_and_store(project.id, script_uuid, wrapped_text, {
        obf_weave     : __obf_weave,
        weave_id      : __weave_id,
        // - record whether this re-weave used the SECURE local-__uw delivery, so /start can tell the   - \\
        // - loader to skip the getgenv().__uw publish for it (per-script leak gate).                    - \\
        weave_local_uw: __obf_weave && weave_local_uw_enabled(),
      })
      if (!__obf.ok) {
        await plan_enforcement.refund_obfuscation(owner_id)
        console.error(`[ - PATCH SCRIPT - ] obfuscation failed, update not applied: ${__obf.error}`)
        const __er = obfuscate_error_response(__obf.error, 'patch')
        return NextResponse.json(models.err_response(__er.message, __er.code), { status: __er.status, headers: hdrs })
      }
      // - a new obfuscated artifact was published → snapshot a version after the row update below. - \\
      __did_reobf = true
    }
  }

  // - persist the extracted pre-init only when a file was uploaded (null = untouched). - \\
  if (__preinit_code !== null) patch.preinit_code = __preinit_code

  let row: Awaited<ReturnType<typeof projects.script_update>>
  try {
    row = await projects.script_update(script_uuid, project.id, patch)
  } catch {
    return NextResponse.json(models.err_response('Failed to update script', 'INTERNAL'), { status: 500, headers: hdrs })
  }
  // - flags (FFA/heartbeat/fast/dev) + a re-uploaded blob live in the bootstrap; bust its cache so   - \\
  // - the loader picks the change up immediately instead of after the 5-min TTL (FFA "couldn't read  - \\
  // - your script_key" bug: stale ffa=false bootstrap kept forcing the whitelist key path).           - \\
  invalidate_bootstrap_cache(script_uuid)
  await Promise.all([
    script_cache_invalidate(script_uuid),
    account_details_cache_invalidate(owner_id),
  ])

  if (__did_reobf) {
    // - snapshot the newly-published obfuscated artifact as a version (obfuscated blob only). non-   - \\
    // - fatal: a versioning hiccup must not fail an otherwise-successful update.                      - \\
    await versioning.snapshot_current_version(owner_id, project.id, script_uuid).catch((e) => {
      console.error('[ - PATCH SCRIPT - ] version snapshot failed (non-fatal):', (e as Error).message)
    })
  }

  if (!access.context.is_owner) {
    record_workspace_activity({
      owner_id    : owner_id,
      actor_id    : access.context.actor_id,
      action      : 'script.updated',
      target_type : 'script',
      target_label: row.name,
      metadata    : { script_id: script_uuid, project_id: project.id, reobfuscated: __did_reobf },
    })
  }

  if (__did_reobf && __source_dm_source) {
    await send_source_upload_dm({
      source      : __source_dm_source.source,
      filename    : __source_dm_source.filename,
      action      : 'replacement',
      owner_id    : owner_id,
      actor_id    : access.context.actor_id,
      project_id  : project.id,
      project_name: project.name,
      script_id   : script_uuid,
      script_name : row.name,
    }).catch(() => {
      console.error('[ - PATCH SCRIPT - ] source DM delivery failed unexpectedly')
    })
  }

  const script = _to_script_item(row, project_uuid)
  return NextResponse.json(models.ok_response({ script }), { headers: hdrs })

}

// !!! BROADCAST MESSAGE TO ALL ACTIVE SESSIONS OF A SCRIPT !!! \\

const __broadcast_schema = z.object({
  title: z.string().min(1).max(64),
  desc : z.string().min(1).max(256),
})

/**
 * @description POST /api/v3/projects/:project_uuid/scripts/:script_uuid/broadcast
 *   queue one toast message for every currently-active session running this script. used by the
 *   "Message All Active Users" button in the script detail modal. visitor receives the same
 *   toast their `loader.message` callback handles for the per-session endpoint — same payload
 *   shape, same delivery path (WS push or HTTP heartbeat drain). non-blocking on the response:
 *   we don't wait for delivered_at like the per-session endpoint does, because waiting for N
 *   heartbeats serially would make the request hang for the slowest visitor.
 * @param {NextRequest} req
 * @param {{ project_uuid: string; script_uuid: string }} params
 * @returns {Promise<NextResponse>} 200 { queued, total_sessions } | 4xx
 */
export async function handle_script_broadcast(

  req   : NextRequest,
  params: { project_uuid: string; script_uuid: string },

): Promise<NextResponse> {

  const ip   = middleware.get_client_ip(req)
  const rl   = rate_limit.check_rate_limit(`script_broadcast:${ip}`, __rl_api_public.window_ms, __rl_api_public.max)
  const hdrs = rate_limit.rate_limit_headers(__rl_api_public.max, rl.remaining, rl.reset_ms)

  if (!rl.allowed) {
    return NextResponse.json(models.err_response('Rate limit exceeded', 'RATE_LIMIT'), { status: 429, headers: hdrs })
  }

  const { project_uuid, script_uuid } = params
  let access
  try {
    access = await require_project_permission(req, project_uuid, 'scripts_manage')
  } catch (error) {
    return workspace_error_response(error, hdrs)
  }
  const owner_id = access.context.owner_id
  if (!__auth_uuid_re.test(project_uuid) || !__auth_uuid_re.test(script_uuid)) {
    return NextResponse.json(models.err_response('Bad request', 'BAD_REQUEST'), { status: 400, headers: hdrs })
  }

  // - verify project ownership + script belongs to project. mirrors the gate on other script    - \\
  // - mutations so the broadcast surface can't be abused to spam someone else's visitors.        - \\
  const project = access.project
  const script = await projects.script_by_id(script_uuid).catch(() => null)
  if (!script || script.project_id !== project.id) {
    return NextResponse.json(models.err_response('Script not found', 'NOT_FOUND'), { status: 404, headers: hdrs })
  }

  const guard = middleware.guard_request(req, { require_json: true })
  if (!guard.ok) {
    return NextResponse.json(models.err_response(guard.error, 'BAD_REQUEST'), { status: 400, headers: hdrs })
  }

  let body: unknown
  try { body = await req.json() }
  catch { return NextResponse.json(models.err_response('Invalid JSON', 'BAD_REQUEST'), { status: 400, headers: hdrs }) }

  const parsed = __broadcast_schema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json(models.err_response(parsed.error.issues[0].message, 'VALIDATION'), { status: 422, headers: hdrs })
  }

  // - look up active sessions for THIS script under THIS project. owner gate above already      - \\
  // - covers cross-project leakage; the (script_id, project_id) WHERE clause is defense-in-depth. - \\
  const sessions = await sessions_dal.sessions_active_by_script(script_uuid, project.id).catch(() => [])
  if (sessions.length === 0) {
    return NextResponse.json(
      models.ok_response({ queued: 0, total_sessions: 0 }),
      { status: 200, headers: hdrs },
    )
  }

  // - structured payload format matches the per-session /actions message branch: the loader   - \\
  // - json-decodes `{t,d}` into Title + Text. plain-string fallback consumers see "title: desc". - \\
  const __title   = parsed.data.title.trim()
  const __desc    = parsed.data.desc.trim()
  const __payload = JSON.stringify({ t: __title, d: __desc })

  // - bulk insert one outbound row per session. errors thrown by the DAL bubble to the catch    - \\
  // - below so the response surfaces a meaningful 500 instead of a silent 0.                     - \\
  let queued = 0
  try {
    queued = await outbound.outbound_enqueue_bulk({
      rows   : sessions.map(s => ({
        session_id: s.session_id,
        project_id: project.id,
        user_id   : s.user_id,
      })),
      payload: __payload,
    })
  } catch (e) {
    console.log('[ - SCRIPT_BROADCAST - ] bulk enqueue failed:', (e as Error).message)
    return NextResponse.json(models.err_response('Failed to queue broadcast', 'INTERNAL'), { status: 500, headers: hdrs })
  }

  return NextResponse.json(
    models.ok_response({ queued, total_sessions: sessions.length }),
    { status: 200, headers: hdrs },
  )

}
