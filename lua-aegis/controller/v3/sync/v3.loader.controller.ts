import { NextRequest, NextResponse } from 'next/server'
import { spawn }                     from 'node:child_process'
import { accept_either_auth }        from '@core/security/accept_either_auth'
import { account_by_id }             from '@core/database/dal/accounts'
import * as loader_builds            from '@core/loader/loader_builds'
import * as loader_testing           from '@core/cache/loader_testing'
import * as exec_log                 from '@core/cache/exec_log'
import * as models                   from '@/models'
import { __OPERATOR_DISCORD_ID }      from '@/lib/constants'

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

  const [testing, test_logs] = await Promise.all([
    loader_testing.get_testing_config().catch(() => null),
    exec_log.read_test().catch(() => []),
  ])

  const status = (() => { try { return loader_builds.get_status() } catch { return null } })()

  return NextResponse.json(
    models.ok_response({ status, testing, test_logs }),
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
        if (typeof body.version !== 'number' || !Number.isFinite(body.version)) {
          return NextResponse.json(models.err_response('Invalid version', 'BAD_REQUEST'), { status: 400, headers: gate.hdrs })
        }
        const build = loader_builds.promote(body.version)
        return NextResponse.json(models.ok_response({ promoted: build }), { status: 200, headers: gate.hdrs })
      }

      case 'rebuild': {
        // - spawn the build script detached; it records a new PENDING build when Luraph finishes (~60s). - \\
        // - operator-gated + best-effort: works on the VPS (LURAPH_API_KEY present), no-ops elsewhere.    - \\
        try {
          const child = spawn('npx', ['tsx', 'scripts/build_loader.ts'], {
            cwd     : process.cwd(),
            env     : process.env,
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

      default:
        return NextResponse.json(models.err_response('Unknown action', 'BAD_REQUEST'), { status: 400, headers: gate.hdrs })
    }
  } catch (e) {
    return NextResponse.json(models.err_response((e as Error).message || 'Action failed', 'ACTION_FAILED'), { status: 500, headers: gate.hdrs })
  }

}
