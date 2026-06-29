import { NextRequest, NextResponse }   from 'next/server'
import { z }                          from 'zod'
import * as rate_limit                from '@core/security/rateLimit'
import * as middleware                from '@core/security/requestGuard'
import * as models                    from '@/models'
import { account_by_email }           from '@core/database/dal/accounts'
import { issue_auth_token }           from '@core/database/dal/auth_tokens'
import { send_password_reset_email }  from '@core/integrations/email/resend'

const __schema      = z.object({ email: z.string().min(3).max(254).email().transform(s => s.trim().toLowerCase()) })
const __reset_ttl_s = 60 * 60
const __window_ms   = 10 * 60 * 1000
// - identical neutral response for every outcome so the endpoint can't confirm whether an email is - \\
// - registered (email enumeration) or trigger a reset email to a victim repeatedly (bombing). - \\
const __neutral     = 'If an account exists for that email, a reset link is on its way.'

/**
 * @description POST /api/v3/auth/forgot-password — request a password-reset link. always responds 200
 *   with the same neutral message, and only actually sends when the account exists AND has a password
 *   AND is verified. rate-limited per-IP and per-email; over the limit silently no-ops (still 200).
 * @param {NextRequest} req
 * @returns {NextResponse} 200 (always, on the happy path) | 400
 */
export async function handle_auth_forgot_password(req: NextRequest): Promise<NextResponse> {

  const guard = middleware.guard_request(req, { require_json: true })
  if (!guard.ok) {
    return NextResponse.json(models.err_response(guard.error, 'BAD_REQUEST'), { status: 400 })
  }

  let body: unknown
  try { body = await req.json() }
  catch { return NextResponse.json(models.err_response('Invalid JSON', 'BAD_REQUEST'), { status: 400 }) }

  const __ok = NextResponse.json(models.msg_response(__neutral), { status: 200 })

  const parsed = __schema.safeParse(body)
  if (!parsed.success) return __ok
  const { email } = parsed.data

  const ip       = middleware.get_client_ip(req)
  const ip_rl    = rate_limit.check_rate_limit(rate_limit.rl_key_ip('forgot_pw', ip), __window_ms, 5)
  const email_rl = rate_limit.check_rate_limit(rate_limit.rl_key_credential('forgot_pw', email), __window_ms, 3)
  if (!ip_rl.allowed || !email_rl.allowed) return __ok

  const account = await account_by_email(email)
  if (account && account.password_hash && account.email_verified) {
    const token = await issue_auth_token(account.id, 'reset', __reset_ttl_s)
    if (token) await send_password_reset_email(email, account.username, token)
  }

  return __ok

}
