import { NextRequest, NextResponse } from 'next/server'
import { z }                        from 'zod'
import * as rate_limit              from '@core/security/rateLimit'
import * as middleware              from '@core/security/requestGuard'
import * as models                  from '@/models'
import { account_by_email }         from '@core/database/dal/accounts'
import { issue_auth_token }         from '@core/database/dal/auth_tokens'
import { send_verification_email }  from '@core/integrations/email/resend'

const __schema          = z.object({ email: z.string().min(3).max(254).email().transform(s => s.trim().toLowerCase()) })
const __verify_ttl_s    = 24 * 60 * 60
// - per-email cooldown: at most ONE resend per minute. per-IP is a wider backstop that caps how many - \\
// - distinct emails a single source can spam (cross-victim email-bomb defense).                       - \\
const __email_window_ms = 60 * 1000
const __ip_window_ms    = 10 * 60 * 1000
// - neutral, identical for every outcome (no account / already verified / sent) so the response can't - \\
// - be used to enumerate which emails are registered or pending. - \\
const __neutral      = 'If that email still needs verification, a new link is on its way.'

/**
 * @description POST /api/v3/auth/resend-verification — re-send the email-verification link. always
 *   responds 200 with the same neutral message (anti-enumeration), and silently no-ops when rate-
 *   limited per-IP or per-email (email-bomb defense) or when the account is missing / already verified.
 * @param {NextRequest} req
 * @returns {NextResponse} 200 (always, on the happy path) | 400
 */
export async function handle_auth_resend_verification(req: NextRequest): Promise<NextResponse> {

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
  const ip_rl    = rate_limit.check_rate_limit(rate_limit.rl_key_ip('resend_verify', ip), __ip_window_ms, 5)
  const email_rl = rate_limit.check_rate_limit(rate_limit.rl_key_credential('resend_verify', email), __email_window_ms, 1)
  if (!ip_rl.allowed || !email_rl.allowed) return __ok

  const account = await account_by_email(email)
  if (account && !account.email_verified) {
    const token = await issue_auth_token(account.id, 'verify', __verify_ttl_s)
    if (token) await send_verification_email(email, account.username, token)
  }

  return __ok

}
