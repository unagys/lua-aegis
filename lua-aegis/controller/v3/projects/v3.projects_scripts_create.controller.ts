import { NextRequest, NextResponse }      from 'next/server'
import { createHash, randomBytes }        from 'node:crypto'
import * as rate_limit                    from '@core/security/rateLimit'
import * as middleware                    from '@core/security/requestGuard'
import * as models                        from '@/models'
import { __rl_api_public }               from '@/lib/constants'
import * as projects                      from '@core/database/dal/projects'
import * as account_registry              from '@core/database/dal/account_registry'
import { plan_allows_ffa }                from '@/lib/plan_limits'
import * as plan_enforcement              from '@core/security/plan_enforcement'
import * as versioning                    from '@core/scripts/versioning'
import { wrap_script_static }            from '@core/loader/wrap_script'
import { weave_source, make_sentinel }   from '@core/loader/weave'
import { weave_enabled, weave_local_uw_enabled, weave_required, __weave_required_reject_message } from '@core/loader/weave_flag'
import { derive_weave_key }              from '@core/crypto/derive_key'
import { extract_preinit }               from '@core/loader/preinit_extract'
import { obfuscate_and_store,
         obfuscate_error_response }      from '@core/loader/luraph'
import { account_details_cache_invalidate } from '@core/cache/account_details_cache'
import type { project_script_item }      from '@/models'
import { require_project_permission }    from '@core/security/workspace_access'
import { record_workspace_activity }      from '@core/database/dal/workspace_activity'
import { workspace_error_response }      from '@/controller/v3/workspaces/v3.workspace_helpers'
import { send_source_upload_dm }          from '@core/integrations/source_upload_dm'
import * as env                          from '@/lib/env'

// - max upload size: 5 MB - \\
const __max_bytes = 5 * 1024 * 1024

/**
 * @description POST /api/v3/projects/:project_uuid/scripts
 *   create a new script inside a project; optionally uploads a .lua file to R2
 * @param {NextRequest} req    - multipart/form-data: name, ffa_mode, silent_mode, heartbeat, fast_mode, file?
 * @param {{ project_uuid: string }} params
 * @returns {NextResponse} 201 { script: project_script_item } | 400 | 401 | 403 | 404 | 429 | 500
 */
export async function handle_create_script(
  req   : NextRequest,
  params: { project_uuid: string },
): Promise<NextResponse> {

  const ip   = middleware.get_client_ip(req)
  const rl   = rate_limit.check_rate_limit(`script_create:${ip}`, __rl_api_public.window_ms, __rl_api_public.max)
  const hdrs = rate_limit.rate_limit_headers(__rl_api_public.max, rl.remaining, rl.reset_ms)

  if (!rl.allowed) {
    return NextResponse.json(models.err_response('Rate limit exceeded', 'RATE_LIMIT'), { status: 429, headers: hdrs })
  }

  const { project_uuid } = params
  let access
  try {
    access = await require_project_permission(req, project_uuid, 'scripts_manage')
  } catch (error) {
    return workspace_error_response(error, hdrs)
  }
  const owner_id = access.context.owner_id

  // - verify project ownership - \\
  const project = access.project

  // - parse multipart form - \\
  let form: FormData
  try {
    form = await req.formData()
  } catch {
    return NextResponse.json(models.err_response('Invalid form data', 'BAD_REQUEST'), { status: 400, headers: hdrs })
  }

  const name        = (form.get('name') as string | null)?.trim() ?? ''
  const ffa_mode    = form.get('ffa_mode')    === 'true'
  const silent_mode = form.get('silent_mode') === 'true'
  const heartbeat   = form.get('heartbeat')   !== 'false'
  const fast_mode   = form.get('fast_mode')   === 'true'
  const file_entry  = form.get('file') as File | null

  // - FFA mode is gated by plan (Pro and above). reject true-writes for ineligible plans; let       - \\
  // - false-writes through on any plan so downgraded users can still clear the flag.                  - \\
  if (ffa_mode) {
    const acct = await account_registry.registry_by_uuid(owner_id)
    if (!plan_allows_ffa(acct?.plan ?? 'free')) {
      return NextResponse.json(
        models.err_response('FFA mode requires a Pro plan or higher', 'UPGRADE_REQUIRED'),
        { status: 402, headers: hdrs },
      )
    }
  }

  // - per-plan active-scripts cap. PLAN_LIMITS[plan].scripts is the total ACTIVE script count across - \\
  // - all owner's projects; reject before DB insert so we don't leave orphan rows on cap-rejection.   - \\
  // - non-atomic count check (acceptable for human-paced clicks; see scripts_capacity comment).        - \\
  const __scripts_cap = await plan_enforcement.scripts_capacity(owner_id, 1)
  if (!__scripts_cap.allowed) {
    return plan_enforcement.plan_limit_response(
      `Reached your plan's ${__scripts_cap.cap}-script limit. Upgrade or delete an existing script before adding more.`,
      hdrs,
    )
  }

  if (!name) {
    return NextResponse.json(models.err_response('Script name is required', 'BAD_REQUEST'), { status: 400, headers: hdrs })
  }

  if (name.length > 64) {
    return NextResponse.json(models.err_response('Script name too long (max 64 chars)', 'BAD_REQUEST'), { status: 400, headers: hdrs })
  }

  // - validate file if provided - \\
  if (file_entry && file_entry.size > __max_bytes) {
    return NextResponse.json(models.err_response('File too large (max 5 MB)', 'BAD_REQUEST'), { status: 400, headers: hdrs })
  }

  // - PRE-WRAP: if a file is present, wrap + validate FIRST before touching DB / R2. all owner-     - \\
  // - facing errors (syntax error, bytecode, empty) are caught here so we never leave an orphan row  - \\
  // - or orphan blob in R2 when validation fails.                                                     - \\
  let __wrap_artifacts: {
    raw_buffer    : Buffer
    raw_size      : number
    raw_checksum  : string
    wrapped_text  : string
    wrapped_buffer: Buffer
    wrapped_size  : number
    wrapped_sha   : string
    injection_id  : string
    obf_weave     : boolean
    weave_id      : string | null
    weave_local_uw: boolean
  } | null = null

  // - LGS_INIT pre-init block extracted from the top of the source ('' when absent). stored on the row - \\
  // - + delivered to the loader as a bsdata slot (Phase 2). dormant until LUA_AEGIS_PREINIT is on.       - \\
  let __preinit_code = ''
  let __source_dm_source: { source: Buffer; filename: string } | null = null

  if (file_entry && file_entry.size > 0) {
    const __original_source = Buffer.from(await file_entry.arrayBuffer())
    let raw_buf              = __original_source
    __source_dm_source       = { source: __original_source, filename: file_entry.name }

    // - bytecode reject: lua bytecode files start with 0x1B. wrap_script_static appends text after - \\
    // - the lua header, which is not compatible with a bytecode payload.                            - \\
    if (raw_buf.length > 0 && raw_buf[0] === 0x1B) {
      return NextResponse.json(
        models.err_response('Lua bytecode is not supported. Upload plain-text .lua source.', 'BAD_REQUEST'),
        { status: 400, headers: hdrs },
      )
    }

    let raw_text = raw_buf.toString('utf-8')

    // - strip UTF-8 BOM if present — luaparse 5.1 rejects BOM as an unexpected symbol - \\
    if (raw_text.charCodeAt(0) === 0xFEFF) {
      raw_text = raw_text.slice(1)
      raw_buf  = Buffer.from(raw_text, 'utf-8')
    }

    if (raw_text.trim().length === 0) {
      return NextResponse.json(models.err_response('Empty script cannot be uploaded.', 'BAD_REQUEST'), { status: 400, headers: hdrs })
    }

    // - LGS_INIT: pull the developer's pre-init block off the TOP of the source BEFORE weave/wrap so the - \\
    // - woven body excludes it (preinit runs in its own chunk pre-auth). invalid macro → 400.            - \\
    {
      const __pi = await extract_preinit(raw_text)
      if ('error' in __pi) {
        return NextResponse.json(models.err_response(__pi.error, 'BAD_REQUEST'), { status: 400, headers: hdrs })
      }
      __preinit_code = __pi.preinit_code
      raw_text       = __pi.stripped_source
      raw_buf        = Buffer.from(raw_text, 'utf-8')
    }

    // - constant-weave (C1.a): when LUA_AEGIS_WEAVE is on, transform the source's string literals    - \\
    // - into session-key __uw(...) calls BEFORE wrapping + bake a sentinel the wrapper verifies. a    - \\
    // - script tree-sitter can't parse cleanly is left un-woven (obf_weave=false → "Need Update").    - \\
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
        // - force-weave (fail-closed): the source can't be woven, so refuse to publish an artifact  - \\
        // - that would ship without live-session literal binding. reject BEFORE the row insert /     - \\
        // - obfuscation so nothing is stored + no quota is spent. reason logged for ops only.         - \\
        console.log('[ - CREATE SCRIPT - ] weave_required reject:', __wv.reason)
        return NextResponse.json(models.err_response(__weave_required_reject_message, 'HARDENING_REQUIRED'), { status: 422, headers: hdrs })
      }
    }

    let wrapped_text: string
    let injection_id: string
    try {
      ({ wrapped: wrapped_text, injection_id } = wrap_script_static(__src_to_wrap, __sentinel))
    } catch (e) {
      console.log('[ - CREATE SCRIPT - ] wrap_script_static threw:', (e as Error).message)
      return NextResponse.json(models.err_response('Failed to wrap script', 'INTERNAL'), { status: 500, headers: hdrs })
    }

    const wrapped_buf = Buffer.from(wrapped_text, 'utf-8')
    __wrap_artifacts = {
      raw_buffer    : raw_buf,
      raw_size      : raw_buf.length,
      raw_checksum  : createHash('sha256').update(raw_buf)    .digest('hex'),
      wrapped_text  ,
      wrapped_buffer: wrapped_buf,
      wrapped_size  : wrapped_buf.length,
      wrapped_sha   : createHash('sha256').update(wrapped_buf).digest('hex'),
      injection_id  ,
      obf_weave     : __obf_weave,
      weave_id      : __weave_id,
      // - did this weave use the SECURE local-__uw delivery? drives the per-script leak gate at /start. - \\
      weave_local_uw: __obf_weave && weave_local_uw_enabled(),
    }
  }

  // - insert script row (file_path null until upload succeeds) - \\
  let row: Awaited<ReturnType<typeof projects.script_create>>
  try {
    row = await projects.script_create({
      project_id     : project.id,
      name,
      version        : '0001',
      status         : 'active',
      ffa_mode,
      dev_consoles   : silent_mode,
      heartbeat,
      fast_mode,
      auto_sec_update      : true,
      file_path            : null,
      file_size_bytes      : null,
      checksum             : null,
      wrapped_file_path    : null,
      wrapped_file_size    : null,
      wrapped_checksum     : null,
      obfuscated_file_path : null,
      obfuscated_file_size : null,
      obf_format           : 1,
      obf_build            : null,
      injection_id         : null,
      obf_weave            : false,
      weave_id             : null,
      preinit_code         : __preinit_code,
      scheduled_restart_at : null,
      scheduled_restart_key: null,
      total_executions     : 0,
    })
  } catch {
    return NextResponse.json(models.err_response('Failed to create script', 'INTERNAL'), { status: 500, headers: hdrs })
  }

  // - OBFUSCATED-ONLY DELIVERY: feed the wrapped text straight to luraph and store ONLY the          - \\
  // - obfuscated blob in R2. raw + wrapped plaintext are NEVER uploaded — the bucket holds nothing    - \\
  // - readable. this is synchronous + fail-closed: if luraph is down/fails we delete the freshly-     - \\
  // - created row and return an error, so a script that can't be obfuscated is never persisted.       - \\
  if (__wrap_artifacts) {
    // - per-plan monthly obfuscation cap. consume a slot before obfuscating; roll the freshly-created - \\
    // - row back on rejection (mirrors the obfuscation-failure rollback below).                        - \\
    if (!await plan_enforcement.try_consume_obfuscation(owner_id)) {
      await projects.script_delete(row.id, project.id).catch(() => {})
      return plan_enforcement.plan_limit_response('Monthly obfuscation limit reached for your plan. Upgrade or wait for the reset.', hdrs)
    }
    const __obf = await obfuscate_and_store(project.id, row.id, __wrap_artifacts.wrapped_text, {
      obf_weave     : __wrap_artifacts.obf_weave,
      weave_id      : __wrap_artifacts.weave_id,
      weave_local_uw: __wrap_artifacts.weave_local_uw,
    })
    if (!__obf.ok) {
      await plan_enforcement.refund_obfuscation(owner_id)
      await projects.script_delete(row.id, project.id).catch(() => {})
      console.error(`[ - CREATE SCRIPT - ] obfuscation failed, row rolled back: ${__obf.error}`)
      const __er = obfuscate_error_response(__obf.error, 'create')
      return NextResponse.json(models.err_response(__er.message, __er.code), { status: __er.status, headers: hdrs })
    }
    // - bust /accounts/details cache so the /scripts page "Obfuscations Left" counter reflects     - \\
    // - the freshly-consumed quota slot on next fetch. parallel patch in v3.script_manage already   - \\
    // - busts the same cache after PATCH-driven re-obfuscations.                                     - \\
    await account_details_cache_invalidate(owner_id)
    // - snapshot the freshly-obfuscated artifact as the first version (obfuscated blob only — never  - \\
    // - raw source). non-fatal: a versioning hiccup must not fail an otherwise-successful create.     - \\
    await versioning.snapshot_current_version(owner_id, project.id, row.id).catch((e) => {
      console.error('[ - CREATE SCRIPT - ] version snapshot failed (non-fatal):', (e as Error).message)
    })
  }

  const script: project_script_item = {
    id             : row.id,
    project_id     : row.project_id,
    name           : row.name,
    status         : row.status as project_script_item['status'],
    version        : row.version,
    uuid           : row.id,
    updated_at     : new Date(row.updated_at).toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }),
    created_at     : new Date(row.created_at).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }),
    ffa_mode       : row.ffa_mode,
    dev_consoles   : row.dev_consoles,
    heartbeat      : row.heartbeat,
    fast_mode      : row.fast_mode,
    auto_sec_update: row.auto_sec_update,
    project_uuid_raw: row.project_id,
  }

  if (!access.context.is_owner) {
    record_workspace_activity({
      owner_id    : owner_id,
      actor_id    : access.context.actor_id,
      action      : 'script.created',
      target_type : 'script',
      target_label: row.name,
      metadata    : { script_id: row.id, project_id: row.project_id },
    })
  }

  if (__source_dm_source) {
    await send_source_upload_dm({
      source      : __source_dm_source.source,
      filename    : __source_dm_source.filename,
      action      : 'initial',
      owner_id    : owner_id,
      actor_id    : access.context.actor_id,
      project_id  : project.id,
      project_name: project.name,
      script_id   : row.id,
      script_name : row.name,
    }).catch(() => {
      console.error('[ - CREATE SCRIPT - ] source DM delivery failed unexpectedly')
    })
  }

  return NextResponse.json(
    models.ok_response({ script }),
    { status: 201, headers: hdrs },
  )

}
