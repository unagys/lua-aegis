import { NextRequest, NextResponse }      from 'next/server'
import { z }                             from 'zod'
import * as rate_limit                   from '@core/security/rateLimit'
import * as middleware                   from '@core/security/requestGuard'
import * as models                       from '@/models'
import { account_by_id, account_update } from '@core/database/dal/accounts'
import { consume_auth_token }            from '@core/database/dal/auth_tokens'
import { hash_password, password_too_common,
         __password_min_len,
         __password_max_len }            from '@core/crypto/password'
import { send_password_changed_email }   from '@core/integrations/email/resend'

const __schema = z.object({
  token       : z.string().min(16).max(128),
  new_password: z.string().min(__password_min_len).max(__password_max_len),
})

/**
 * @description POST /api/v3/auth/reset-password — set a new password from a reset token. the new
 *   password is validated BEFORE the token is consumed so a weak-password retry doesn't burn the
 *   link. clicking a reset link proves email ownership, so email_verified is set true here too.
 *   cred_epoch is bumped to invalidate every older session (enforced on the next /auth/me), and a
 *   "password changed" notice is emailed so an unauthorized reset is noticed.
 * @param {NextRequest} req
 * @returns {NextResponse} 200 | 400 | 422 | 429
 */
export async function handle_auth_reset_password(req: NextRequest): Promise<NextResponse> {

  const ip = middleware.get_client_ip(req)
  const rl = rate_limit.check_rate_limit(rate_limit.rl_key_ip('reset_pw', ip), 60_000, 10)
  if (!rl.allowed) {
    return NextResponse.json(models.err_response('Too many attempts — try again shortly', 'RATE_LIMIT'), { status: 429 })
  }

  const guard = middleware.guard_request(req, { require_json: true })
  if (!guard.ok) {
    return NextResponse.json(models.err_response(guard.error, 'BAD_REQUEST'), { status: 400 })
  }

  let body: unknown
  try { body = await req.json() }
  catch { return NextResponse.json(models.err_response('Invalid JSON', 'BAD_REQUEST'), { status: 400 }) }

  const parsed = __schema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json(models.err_response('Password must be at least 8 characters', 'VALIDATION'), { status: 422 })
  }
  const { token, new_password } = parsed.data

  // - reject weak passwords BEFORE consuming the token so the user can retry with the same link. - \\
  if (password_too_common(new_password)) {
    return NextResponse.json(models.err_response('Choose a less common password', 'WEAK_PASSWORD'), { status: 422 })
  }

  const account_id = await consume_auth_token(token, 'reset')
  if (!account_id) {
    return NextResponse.json(models.err_response('Reset link is invalid or has expired', 'INVALID_TOKEN'), { status: 400 })
  }

  const account = await account_by_id(account_id)
  if (!account) {
    return NextResponse.json(models.err_response('Reset link is invalid or has expired', 'INVALID_TOKEN'), { status: 400 })
  }

  const password_hash = await hash_password(new_password)
  await account_update(account_id, {
    password_hash,
    email_verified: true,
    cred_epoch    : (account.cred_epoch ?? 0) + 1,
  })

  // - notify the account so an unauthorized reset gets noticed. non-blocking. - \\
  if (account.email) await send_password_changed_email(account.email, account.username).catch(() => {})

  return NextResponse.json(models.ok_response({ reset: true }), { status: 200 })

}
