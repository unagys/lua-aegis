import { NextRequest, NextResponse } from 'next/server'
import { spawn }                     from 'node:child_process'
import { randomBytes }               from 'node:crypto'
import { accept_either_auth }        from '@core/security/accept_either_auth'
import { account_by_id }             from '@core/database/dal/accounts'
import * as loader_builds            from '@core/loader/loader_builds'
import { get_luraph_node_options }   from '@core/loader/luraph'
import * as loader_testing           from '@core/cache/loader_testing'
import * as loader_dev               from '@core/cache/loader_dev'
import * as exec_log                 from '@core/cache/exec_log'
import * as models                   from '@/models'
import { __OPERATOR_DISCORD_ID }      from '@/lib/constants'
import { mint_dev_token, DEV_TOKEN_TTL_MS } from '@core/auth/dev_loader_token'

// - operator-only "Loader" tab backend. GET returns build status + testing config + recent verbose   - \\
// - lines; POST runs an action (promote / revert / rebuild / testing-config / testing-clear). every    - \\
// - entry point is gated to the single operator discord_id, same as the other /sync controllers.       - \\

/**
 * @description resolve the caller and enforce the operator gate. returns the auth headers on success or
 *   a ready-to-return 401/403 NextResponse on failure.
 * @param {NextRequest} req
 * @returns {Promise<{ ok: true; hdrs: Record<string, string> } | { ok: false; response: NextResponse }>}
 */
async function __operator_gate(
  req: NextRequest,
): Promise<{ ok: true; hdrs: Record<string, string> } | { ok: false; response: NextResponse }> {

  const gate = await accept_either_auth(req, 'sync_loader')
  if (!gate.ok) return { ok: false, response: gate.response }

  const account = await account_by_id(gate.account_id).catch(() => null)
  if (!account || account.discord_id !== __OPERATOR_DISCORD_ID) {
    return { ok: false, response: NextResponse.json(models.err_response('Forbidden', 'FORBIDDEN'), { status: 403, headers: gate.hdrs }) }
  }
  return { ok: true, hdrs: gate.hdrs }

}

/**
 * @description GET /api/v3/sync/loader — operator-only. returns { status, testing, test_logs }.
 * @param {NextRequest} req
 * @returns {Promise<NextResponse>}
 */
export async function handle_loader_get(req: NextRequest): Promise<NextResponse> {

  const gate = await __operator_gate(req)
  if (!gate.ok) return gate.response

  const [testing, test_logs, dev] = await Promise.all([
    loader_testing.get_testing_config().catch(() => null),
    exec_log.read_test().catch(() => []),
    loader_dev.get_dev_config().catch(() => null),
  ])

  const status = (() => { try { return loader_builds.get_status() } catch { return null } })()

  return NextResponse.json(
    models.ok_response({ status, testing, test_logs, dev }),
    { status: 200, headers: gate.hdrs },
  )

}

interface loader_action_body {
  action            : string
  version          ?: number
  note             ?: string
  enabled          ?: boolean
  operator_sessions?: boolean
  script_ids       ?: string[]
  key_ids          ?: string[]
  roblox_ids       ?: string[]
  luraph_options   ?: Record<string, string | boolean>
}

async function __wait_dev_config_cache_expiry(): Promise<void> {

  await new Promise(resolve => setTimeout(resolve, loader_dev.DEV_CONFIG_CACHE_TTL_MS + 100))

}

/**
 * @description POST /api/v3/sync/loader — operator-only. dispatches on `action`:
 *   promote | revert (both promote a build to live) · rebuild (spawn build_loader.ts) ·
 *   testing-config (merge testing flags) · testing-clear (flush verbose stream).
 * @param {NextRequest} req
 * @returns {Promise<NextResponse>}
 */
export async function handle_loader_action(req: NextRequest): Promise<NextResponse> {

  const gate = await __operator_gate(req)
  if (!gate.ok) return gate.response

  const body = (await req.json().catch(() => null)) as loader_action_body | null
  if (!body || typeof body.action !== 'string') {
    return NextResponse.json(models.err_response('Missing action', 'BAD_REQUEST'), { status: 400, headers: gate.hdrs })
  }

  try {
    switch (body.action) {

      case 'promote':
      case 'revert': {
        if (typeof body.version !== 'number' || !Number.isSafeInteger(body.version) || body.version <= 0) {
          return NextResponse.json(models.err_response('Invalid version', 'BAD_REQUEST'), { status: 400, headers: gate.hdrs })
        }
        if (!loader_builds.read_verified_build(body.version)) {
          return NextResponse.json(models.err_response('Build not found or failed verification', 'NOT_FOUND'), { status: 404, headers: gate.hdrs })
        }
        // - Revoke the stage durably before exposing a version as live. The bounded wait lets every - \\
        // - auth node discard an earlier enabled in-memory snapshot before promotion starts.        - \\
        await loader_dev.set_dev_config({
          enabled       : false,
          dev_version   : null,
          dev_stage_id  : null,
          dev_sha256    : null,
          dev_size_bytes: null,
        })
        await __wait_dev_config_cache_expiry()
        const build = loader_builds.promote(body.version)
        return NextResponse.json(models.ok_response({ promoted: build }), { status: 200, headers: gate.hdrs })
      }

      case 'rebuild': {
        // - spawn the build script detached; it records a new PENDING build when Luraph finishes (~60s). - \\
        // - operator-gated + best-effort: works on the VPS (LURAPH_API_KEY present), no-ops elsewhere.    - \\
        // - the pending build is obfuscated with the dev-config Luraph options (empty = node defaults), so - \\
        // - what you stage + test in dev ships byte-identical when published.                              - \\
        const __build_cfg = await loader_dev.get_dev_config().catch(() => null)
        try {
          const child = spawn('npx', ['tsx', 'scripts/build_loader.ts'], {
            cwd     : process.cwd(),
            env     : { ...process.env, LURAPH_OPTIONS: JSON.stringify(__build_cfg?.luraph_options ?? {}) },
            detached: true,
            stdio   : 'ignore',
          })
          child.unref()
        } catch (e) {
          return NextResponse.json(models.err_response(`Rebuild failed to start: ${(e as Error).message}`, 'REBUILD_FAILED'), { status: 500, headers: gate.hdrs })
        }
        return NextResponse.json(models.msg_response('Rebuild started — a pending build appears here when Luraph finishes (~60s).'), { status: 202, headers: gate.hdrs })
      }

      case 'set-note': {
        if (typeof body.version !== 'number' || !Number.isFinite(body.version)) {
          return NextResponse.json(models.err_response('Invalid version', 'BAD_REQUEST'), { status: 400, headers: gate.hdrs })
        }
        const updated = loader_builds.set_note(body.version, typeof body.note === 'string' ? body.note.slice(0, 200) : '')
        if (!updated) {
          return NextResponse.json(models.err_response('Build not found', 'NOT_FOUND'), { status: 404, headers: gate.hdrs })
        }
        return NextResponse.json(models.ok_response({ build: updated }), { status: 200, headers: gate.hdrs })
      }

      case 'testing-config': {
        const next = await loader_testing.set_testing_config({
          enabled          : body.enabled,
          operator_sessions: body.operator_sessions,
          script_ids       : body.script_ids,
          key_ids          : body.key_ids,
        })
        return NextResponse.json(models.ok_response({ testing: next }), { status: 200, headers: gate.hdrs })
      }

      case 'testing-clear': {
        await exec_log.clear_test()
        return NextResponse.json(models.msg_response('Testing console cleared'), { status: 200, headers: gate.hdrs })
      }

      case 'dev-config': {
        // - only override keys actually present in the body so an enable-toggle doesn't wipe the    - \\
        // - allowlists / luraph options (set_dev_config merges; absent keys keep their stored value). - \\
        const patch: Partial<loader_dev.loader_dev_config> = {}
        if (typeof body.enabled === 'boolean')                              patch.enabled        = body.enabled
        if (Array.isArray(body.roblox_ids))                                 patch.roblox_ids     = body.roblox_ids
        if (Array.isArray(body.script_ids))                                 patch.script_ids     = body.script_ids
        if (Array.isArray(body.key_ids))                                    patch.key_ids        = body.key_ids
        if (body.luraph_options && typeof body.luraph_options === 'object') patch.luraph_options = body.luraph_options
        const __current       = await loader_dev.get_dev_config()
        const __scope_changed = Array.isArray(body.roblox_ids)
          || Array.isArray(body.script_ids)
          || Array.isArray(body.key_ids)
        if (body.enabled === false) {
          patch.dev_version    = null
          patch.dev_stage_id   = null
          patch.dev_sha256     = null
          patch.dev_size_bytes = null
        } else if (__scope_changed && loader_dev.is_pinned_dev_config(__current)) {
          patch.dev_stage_id = randomBytes(16).toString('hex')
        }
        const next = await loader_dev.set_dev_config(patch)
        if (body.enabled === false || __scope_changed) await __wait_dev_config_cache_expiry()
        return NextResponse.json(models.ok_response({ dev: next }), { status: 200, headers: gate.hdrs })
      }

      case 'dev-token': {
        // - mint a short-lived operator token for the dev loader snippet. the gate already proved the - \\
        // - caller is the operator, so mint for __OPERATOR_DISCORD_ID. dev mode must be ON.            - \\
        const cfg = await loader_dev.get_dev_config().catch(() => null)
        if (!cfg || !loader_dev.is_pinned_dev_config(cfg)) {
          return NextResponse.json(models.err_response('Development mode is off', 'DEV_OFF'), { status: 409, headers: gate.hdrs })
        }
        const token = mint_dev_token(__OPERATOR_DISCORD_ID, {
          loader_version: cfg.dev_version as number,
          stage_id      : cfg.dev_stage_id as string,
          sha256        : cfg.dev_sha256 as string,
        })
        return NextResponse.json(models.ok_response({ token, expires_in_ms: DEV_TOKEN_TTL_MS }), { status: 200, headers: gate.hdrs })
      }

      case 'dev-stage': {
        // - stage a pending build as the un-released dev loader: enable dev mode + point dev_version at  - \\
        // - it. served via luaegisdev to admins (token) until published (promote → dev off).             - \\
        if (typeof body.version !== 'number' || !Number.isSafeInteger(body.version) || body.version <= 0) {
          return NextResponse.json(models.err_response('Invalid version', 'BAD_REQUEST'), { status: 400, headers: gate.hdrs })
        }
        const __pending = loader_builds.read_verified_pending_build(body.version)
        if (!__pending) {
          return NextResponse.json(models.err_response('Pending build not found or failed verification', 'NOT_FOUND'), { status: 404, headers: gate.hdrs })
        }
        const next = await loader_dev.set_dev_config({
          enabled       : true,
          dev_version   : __pending.build.version,
          dev_stage_id  : randomBytes(16).toString('hex'),
          dev_sha256    : __pending.build.sha256,
          dev_size_bytes: __pending.build.size_bytes,
        })
        await __wait_dev_config_cache_expiry()
        return NextResponse.json(models.ok_response({ dev: next }), { status: 200, headers: gate.hdrs })
      }

      default:
        return NextResponse.json(models.err_response('Unknown action', 'BAD_REQUEST'), { status: 400, headers: gate.hdrs })
    }
  } catch (e) {
    return NextResponse.json(models.err_response((e as Error).message || 'Action failed', 'ACTION_FAILED'), { status: 500, headers: gate.hdrs })
  }

}

/**
 * @description GET /api/v3/sync/loader/luraph-nodes — operator-only. proxies the live Luraph node option
 *   surface (+ our verified defaults) so the dev-mode Luraph modal renders options dynamically.
 * @param {NextRequest} req
 * @returns {Promise<NextResponse>}
 */
export async function handle_luraph_nodes(req: NextRequest): Promise<NextResponse> {

  const gate = await __operator_gate(req)
  if (!gate.ok) return gate.response

  const __r = await get_luraph_node_options()
  if (!__r.ok) {
    return NextResponse.json(models.err_response(`Luraph unavailable: ${__r.error}`, 'LURAPH_UNAVAILABLE'), { status: 503, headers: gate.hdrs })
  }
  return NextResponse.json(
    models.ok_response({ recommended_id: __r.recommendedId, options: __r.options, defaults: __r.defaults }),
    { status: 200, headers: gate.hdrs },
  )

}
