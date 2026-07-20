import { NextRequest, NextResponse } from 'next/server'
import { z }                         from 'zod'
import * as rate_limit               from '@core/security/rateLimit'
import * as middleware               from '@core/security/requestGuard'
import * as models                   from '@/models'
import * as audit                    from '@core/logger/audit'
import * as hash                     from '@core/crypto/hash'
import { __rl_key_generate,
         __key_length,
         __key_alphabet,
         __unused_keys_per_account_cap } from '@/lib/constants'
import * as jose                     from 'jose'
import * as projects_dal             from '@core/database/dal/projects'
import * as unused_keys              from '@core/database/dal/unused_keys'
import * as plan_enforcement         from '@core/security/plan_enforcement'
import * as env                      from '@/lib/env'
import { require_project_permission } from '@core/security/workspace_access'
import { workspace_error_response }   from '@/controller/v3/workspaces/v3.workspace_helpers'

const __schema = z.object({
  label       : z.string().max(64).optional(),
  script_id   : z.string().uuid(),
  expires_days: z.number().int().min(1).max(3650).optional(),
})

/**
 * @description generate a fresh 32-char mixed-case license key
 * @returns {string}
 */
function gen_key(): string {

  const arr = crypto.getRandomValues(new Uint8Array(__key_length))
  return Array.from(arr).map(b => __key_alphabet[b % __key_alphabet.length]).join('')

}

/**
 * @description POST /api/v3/keys/generate — single-key generate (Discord bot integration)
 *   inserts one row into `unused_keys` for the given script.
 *   the key transitions into `users` automatically on first execution via the auth flow.
 * @param {NextRequest} req
 * @returns {NextResponse} 201 { key, label, key_expire } | 4xx
 */
export async function handle_keys_generate(req: NextRequest): Promise<NextResponse> {

  const ip   = middleware.get_client_ip(req)
  const rl   = rate_limit.check_rate_limit(`key_gen:${ip}`, __rl_key_generate.window_ms, __rl_key_generate.max)
  const hdrs = rate_limit.rate_limit_headers(__rl_key_generate.max, rl.remaining, rl.reset_ms)

  if (!rl.allowed) {
    return NextResponse.json(models.err_response('Rate limit exceeded', 'RATE_LIMIT'), { status: 429, headers: hdrs })
  }

  const guard = middleware.guard_request(req, { require_json: true })
  if (!guard.ok) {
    return NextResponse.json(models.err_response(guard.error, 'BAD_REQUEST'), { status: 400, headers: hdrs })
  }

  let body: unknown
  try { body = await req.json() }
  catch { return NextResponse.json(models.err_response('Invalid JSON', 'BAD_REQUEST'), { status: 400, headers: hdrs }) }

  const parsed = __schema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json(models.err_response(parsed.error.issues[0].message, 'VALIDATION'), { status: 422, headers: hdrs })
  }

  const { label, script_id, expires_days } = parsed.data

  // - resolve caller identity. BOTH paths must produce a verified owner_id; null is no longer    - \\
  // - tolerated. previously the route accepted owner_id=null silently for "bot integrations"    - \\
  // - which let any unauthenticated caller mint keys for any script (cross-tenant CRITICAL).     - \\
  // - accepts session cookie (dashboard) OR Authorization: Bearer <session-JWT> (CLI tools).     - \\
  let owner_id: string | null = null
  const __cookie_token = req.cookies.get('__atmc__sess__')?.value
  const __bearer_token = req.headers.get('authorization')?.replace('Bearer ', '').trim()
  const __jwt_token    = __cookie_token ? null : __bearer_token
  if (__jwt_token) {
    try {
      const secret      = new TextEncoder().encode(env.req_secret('JWT_SECRET', 'dev-secret-change-me'))
      const { payload } = await jose.jwtVerify(__jwt_token, secret, { algorithms: ['HS256'] })
      owner_id          = typeof payload.sub === 'string' && payload.sub.length > 0 ? payload.sub : null
    } catch { owner_id = null }
  }
  if (!__cookie_token && !owner_id) {
    return NextResponse.json(models.err_response('Unauthorized', 'UNAUTHORIZED'), { status: 401, headers: hdrs })
  }

  // - script must exist - \\
  const script = await projects_dal.script_by_id(script_id).catch(() => null)
  if (!script) {
    return NextResponse.json(models.err_response('Script not found', 'NOT_FOUND'), { status: 404, headers: hdrs })
  }

  // - ownership gate: caller must own the project that owns this script. project_by_id filters - \\
  // - by (id, owner_id) so a non-owner gets null → 404 (preserves existence ambiguity).         - \\
  if (__cookie_token) {
    try {
      const access = await require_project_permission(req, script.project_id, 'keys_manage')
      owner_id = access.context.owner_id
    } catch (error) {
      return workspace_error_response(error, hdrs)
    }
  } else {
    const __owned_project = await projects_dal.project_by_id(script.project_id, owner_id!).catch(() => null)
    if (!__owned_project) {
      return NextResponse.json(models.err_response('Script not found', 'NOT_FOUND'), { status: 404, headers: hdrs })
    }
  }
  const __owner_id = owner_id!

  // - per-account cap (1000 unclaimed keys total across every project). free a slot by claiming - \\
  // - or deleting an existing key. enforced here AND on mass-gen / import — every insert path. - \\
  try {
    const __existing = await unused_keys.unused_count_by_owner(__owner_id)
    if (__existing + 1 > __unused_keys_per_account_cap) {
      return NextResponse.json(
        models.err_response(
          `Reached the ${__unused_keys_per_account_cap}-key cap for unclaimed keys on this account (currently ${__existing}). Claim or delete some before generating more.`,
          'CAP_EXCEEDED',
        ),
        { status: 409, headers: hdrs },
      )
    }
  } catch (e) {
    console.log('[ - KEY_GENERATE - ] count_by_owner failed:', (e as Error).message)
    return NextResponse.json(models.err_response('Failed to validate key cap', 'INTERNAL'), { status: 500, headers: hdrs })
  }

  // - per-plan active-keys cap. atomically reserves 1 slot inside a row-level lock so concurrent  - \\
  // - generate requests can't collectively exceed the cap (closes TOCTOU race vs. keys_capacity). - \\
  let __consumed = false
  try {
    const __res = await plan_enforcement.try_consume_keys(__owner_id, 1)
    if (!__res.allowed) {
      return plan_enforcement.plan_limit_response(`Reached your plan's ${__res.cap} active-key limit. Upgrade or remove keys.`, hdrs)
    }
    __consumed = true
  } catch (e) {
    console.log('[ - KEY_GENERATE - ] try_consume_keys failed:', (e as Error).message)
    return NextResponse.json(models.err_response('Failed to validate plan limit', 'INTERNAL'), { status: 500, headers: hdrs })
  }

  const key        = gen_key()
  const __now_s    = Math.floor(Date.now() / 1000)
  const key_expire = expires_days ? __now_s + expires_days * 86400 : null
  const ip_hash    = await hash.hash_ip(ip, env.req_secret('SCRIPT_HMAC_SECRET', 'dev-hmac-secret'))

  try {
    await unused_keys.unused_insert_batch([{
      key,
      project_id: script.project_id,
      script_id,
      key_note  : label ?? '',
      key_expire,
      owner_id: __owner_id,
    }])
  } catch (e) {
    console.log('[ - KEY_GENERATE - ] insert failed:', (e as Error).message)
    // - refund the reserved slot so the counter stays accurate after a failed insert - \\
    if (__consumed) await plan_enforcement.release_keys(__owner_id, 1)
    return NextResponse.json(models.err_response('Failed to generate key', 'INTERNAL'), { status: 500, headers: hdrs })
  }

  audit.audit_log({
    event   : 'key.generate',
    ip_hash,
    metadata: { mode: 'single', label, expires_days, script_id, project_id: script.project_id, owner_id: __owner_id },
  })

  return NextResponse.json(
    models.ok_response({ key, label: label ?? '', key_expire }),
    { status: 201, headers: hdrs },
  )

}
