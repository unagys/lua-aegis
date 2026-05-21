import { NextRequest, NextResponse }    from 'next/server'
import * as jose                        from 'jose'
import * as rate_limit                  from '@core/security/rateLimit'
import * as middleware                  from '@core/security/requestGuard'
import * as models                      from '@/models'
import { __rl_api_public }             from '@/lib/constants'
import * as env                         from '@/lib/env'
import * as account_registry            from '@core/database/dal/account_registry'
import { make_endpoint_cache }          from '@core/cache/_simple_endpoint_cache'
import type { announcement_item,
              announcement_response }  from '@/models'

// - cache merged per-account + global announcement list. 60s TTL caps lag on global toggles + the   - \\
// - relative-time bands (>7d / <24h / expired). dashboard refreshes once a minute is fine.            - \\
const __announcement_cache = make_endpoint_cache('system:announcement', 60)

// - thresholds for the per-account expiry warnings. tuned so users see "<7d" as a soft     - \\
// -  warning and "<24h" as a hard danger banner. expired accounts get the read-only notice. - \\
const __WARN_SECONDS   = 7 * 24 * 60 * 60
const __DANGER_SECONDS = 24 * 60 * 60

/**
 * @description global / system-wide announcements. read from env so ops can flip on a maintenance
 *   banner without a redeploy. format: JSON array of `announcement_item` objects (id/kind/level/...).
 *   when unset or unparseable → empty array.
 * @returns {announcement_item[]}
 */
function __global_announcements(): announcement_item[] {

  const raw = process.env.AEGIS_SYSTEM_ANNOUNCEMENTS
  if (!raw) return []
  try {
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed as announcement_item[] : []
  } catch {
    return []
  }

}

/**
 * @description GET /api/v3/system/announcement — list active announcements for the authed account.
 *   merges per-account notices (expiring/expired) with global system announcements (maintenance, etc.).
 *   when the account is expired, `read_only` is set on the item so the dashboard can gate writes.
 * @param {NextRequest} req
 * @returns {NextResponse} 200 announcement_response | 401 | 429
 */
export async function handle_system_announcement(req: NextRequest): Promise<NextResponse> {

  const ip   = middleware.get_client_ip(req)
  const rl   = rate_limit.check_rate_limit(`sys_announce:${ip}`, __rl_api_public.window_ms, __rl_api_public.max)
  const hdrs = rate_limit.rate_limit_headers(__rl_api_public.max, rl.remaining, rl.reset_ms)

  if (!rl.allowed) {
    return NextResponse.json(models.err_response('Rate limit exceeded', 'RATE_LIMIT'), { status: 429, headers: hdrs })
  }

  // - verify session - \\
  const token = req.cookies.get('__atmc__sess__')?.value
  if (!token) {
    return NextResponse.json(models.err_response('Unauthorized', 'UNAUTHORIZED'), { status: 401, headers: hdrs })
  }

  let session_sub: string
  try {
    const secret      = new TextEncoder().encode(env.req_secret('JWT_SECRET', 'dev-secret-change-me'))
    const { payload } = await jose.jwtVerify(token, secret, { algorithms: ['HS256'] })
    session_sub       = payload.sub as string
  } catch {
    return NextResponse.json(models.err_response('Invalid session', 'UNAUTHORIZED'), { status: 401, headers: hdrs })
  }

  // !!! cache lookup · per-account key !!! \\
  const __cached = await __announcement_cache.get(session_sub)
  if (__cached) {
    return NextResponse.json(models.ok_response(__cached as announcement_response), { headers: hdrs })
  }

  const account = await account_registry.registry_by_uuid(session_sub)
  const list   : announcement_item[] = []
  const now_s   = Math.floor(Date.now() / 1000)

  // - per-account expiry notices, derived from the account's expiry_date_unix - \\
  if (account?.expiry_date_unix) {
    const __remain = account.expiry_date_unix - now_s
    if (__remain <= 0) {
      // - expired → surfaced by the ExpiredAccountModal (driven by the session's exp_unix), NOT a   - \\
      // - banner. emit nothing here so the non-modal "Your account has expired" notice never shows.   - \\
    } else if (__remain <= __DANGER_SECONDS) {
      list.push({
        id        : `acct_expiring_24h:${account.uuid}`,
        kind      : 'expiry_warning',
        level     : 'danger',
        title     : 'Account expires in less than 24 hours',
        message   : 'Renew now to avoid service interruption.',
        expires_at: account.expiry_date_unix,
        read_only : false,
      })
    } else if (__remain <= __WARN_SECONDS) {
      list.push({
        id        : `acct_expiring_7d:${account.uuid}`,
        kind      : 'expiry_warning',
        level     : 'warning',
        title     : 'Account expiring soon',
        message   : `${Math.ceil(__remain / 86400)} days left before your account expires.`,
        expires_at: account.expiry_date_unix,
        read_only : false,
      })
    }
  }

  // - merge in any global announcements (maintenance, etc.) - \\
  list.push(...__global_announcements())

  const response: announcement_response = {
    message: 'OK',
    list,
  }

  await __announcement_cache.seed(session_sub, response)

  return NextResponse.json(models.ok_response(response), { headers: hdrs })

}
