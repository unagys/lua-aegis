import { NextRequest, NextResponse } from 'next/server'
import { timingSafeEqual }          from 'node:crypto'
import { z }                        from 'zod'
import * as rate_limit              from '@core/security/rateLimit'
import * as middleware              from '@core/security/requestGuard'
import * as models                  from '@/models'
import * as invite_codes            from '@core/database/dal/invite_codes'
import * as env                     from '@/lib/env'
import { __rl_admin_invite }        from '@/lib/constants'

// - constant-time string compare for the INTERNAL_API_KEY header. avoids the !== timing oracle. - \\
function __ct_equal(a: string, b: string): boolean {

  if (a.length !== b.length) return false
  try {
    return timingSafeEqual(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'))
  } catch {
    return false
  }

}

// - plan_type: 1 = starter, 2 = pro, 3 = pro_plus, 4 = max - \\
// - accepts numeric (1|2|3|4) or string ('starter'|'pro'|'pro_plus'|'pro-plus'|'max'|'business'|'enterprise') - \\
// - business / enterprise are kept as aliases for max for back-compat with any admin tooling already in flight. - \\
const __plan_str_map: Record<string, 1 | 2 | 3 | 4> = {
  starter   : 1,
  pro       : 2,
  pro_plus  : 3,
  'pro-plus': 3,
  max       : 4,
  business  : 4,
  enterprise: 4,
}

const __schema = z.object({
  plan_type : z.union([
    z.number().int().min(1).max(4),
    z.string().refine(s => s in __plan_str_map, { message: 'plan_type must be starter|pro|pro_plus|max or 1|2|3|4' }),
  ]).transform(v => (typeof v === 'number' ? v as 1 | 2 | 3 | 4 : __plan_str_map[v])),
  created_by   : z.string().max(64),
  duration_days: z.number().int().min(1).max(3650).optional().default(30),
})

/**
 * @description POST /api/v4/admin/keys/invite_code/generate
 *   generates a new invite code — restricted to internal bot callers via X-Internal-Key header
 *   plaintext code is stored in DB and returned in the response
 * @param {NextRequest} req
 * @returns {NextResponse} 201 { invite_code, plan_type, created_at } | 401 | 422 | 429
 */
export async function handle_admin_invite_code_generate(req: NextRequest): Promise<NextResponse> {

  // - rate limit by IP - \\
  const ip  = middleware.get_client_ip(req)
  const rl  = rate_limit.check_rate_limit(`admin_invite:${ip}`, __rl_admin_invite.window_ms, __rl_admin_invite.max)
  const hdrs = rate_limit.rate_limit_headers(__rl_admin_invite.max, rl.remaining, rl.reset_ms)

  if (!rl.allowed) {
    return NextResponse.json(models.err_response('Rate limit exceeded', 'RATE_LIMIT'), { status: 429, headers: hdrs })
  }

  // - internal-only: verify X-Internal-Key header via constant-time compare - \\
  const internal_key = req.headers.get('x-internal-key') ?? ''
  const expected_key = env.req_secret('INTERNAL_API_KEY', '')

  if (!expected_key || !__ct_equal(internal_key, expected_key)) {
    return NextResponse.json(models.err_response('Forbidden', 'FORBIDDEN'), { status: 403, headers: hdrs })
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

  const { plan_type, created_by, duration_days } = parsed.data

  // - generate 16-char uppercase alphanumeric code — stored as plaintext - \\
  const plaintext = invite_codes.gen_code(16).toUpperCase()

  try {

    const row = await invite_codes.invite_code_create({
      invite_code  : plaintext,
      plan_type,
      created_by,
      duration_days,
    })

    return NextResponse.json(
      models.ok_response({
        invite_code  : row.invite_code,
        plan_type    : row.plan_type,
        duration_days: row.duration_days,
        created_at   : row.created_at,
      }),
      { status: 201, headers: hdrs },
    )

  } catch (err) {

    console.log(`[ - ADMIN INVITE GEN - ] db error: ${(err as Error).message}`)
    return NextResponse.json(models.err_response('Internal server error', 'INTERNAL'), { status: 500, headers: hdrs })

  }

}
