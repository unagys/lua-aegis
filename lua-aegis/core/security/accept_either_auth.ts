import { NextRequest, NextResponse }       from 'next/server'
import { api_key_gate, read_bearer }        from '@core/security/apiKeyAuth'
import { verify_cookie }                    from '@core/security/cookie_session'
import * as rate_limit                      from '@core/security/rateLimit'
import * as middleware                      from '@core/security/requestGuard'
import * as models                          from '@/models'
import { __rl_api_public }                  from '@/lib/constants'
import { account_banned_response }          from '@core/security/account_access'
import { is_account_banned_cached }         from '@core/security/ban_cache'
import { require_project_permission,
         require_workspace_permission,
         workspace_access_error }           from '@core/security/workspace_access'
import type { workspace_context,
              workspace_permission }         from '@/models'

// - dual-auth resolver. accepts EITHER `Authorization: Bearer <api_key>` (bot/external) OR the      - \\
// -  dashboard's session cookie `__atmc__sess__` (logged-in browser). returns a unified shape so     - \\
// -  controllers can call this in place of api_key_gate and not branch on auth type.                  - \\
// -                                                                                                    - \\
// - resolution order:                                                                                  - \\
// -   1. apply per-IP rate limit (same bucket as api_key_gate uses, so abuse is bounded across both    - \\
// -      auth modes).                                                                                   - \\
// -   2. if a Bearer header is present → defer to api_key_gate. its response (ok or 401/500) wins.      - \\
// -      this preserves existing behavior for all bot callers.                                          - \\
// -   3. else if the session cookie is present and validates → return ok with account_id = sub.         - \\
// -   4. else → unified 401 envelope.                                                                   - \\
// -                                                                                                     - \\
// - controllers that use this should treat `account_id` the same way they used `account.id` from        - \\
// -  api_key_gate — pass it to projects.project_by_id() for ownership. the `via` field is reported       - \\
// -  for telemetry / audit purposes; business logic should be identical regardless.                       - \\

export interface either_auth_ok {
  ok        : true
  account_id: string
  hdrs      : Record<string, string>
  via       : 'bearer' | 'cookie'
  workspace?: workspace_context
}

export interface either_auth_err {
  ok      : false
  response: NextResponse
}

/**
 * @description try Bearer api_key auth first; if no Bearer header present, fall back to dashboard
 *   session cookie. on neither, return a unified 401.
 * @param {NextRequest} req
 * @param {string}      bucket - rate-limit bucket label (matches existing api_key_gate convention)
 * @returns {Promise<either_auth_ok | either_auth_err>}
 */
export async function accept_either_auth(

  req   : NextRequest,
  bucket: string,
  access?: { permission: workspace_permission; project_id?: string },

): Promise<either_auth_ok | either_auth_err> {

  // - if Bearer is provided, defer entirely to api_key_gate (handles rate limit + lookup + 401/500). -\\
  if (read_bearer(req)) {
    const __r = await api_key_gate(req, bucket)
    if (!__r.ok) return __r
    return { ok: true, account_id: __r.account.id, hdrs: __r.hdrs, via: 'bearer' }
  }

  // - cookie path: do our own rate-limit + verify -\\
  const __ip   = middleware.get_client_ip(req)
  const __rl   = rate_limit.check_rate_limit(`${bucket}:${__ip}`, __rl_api_public.window_ms, __rl_api_public.max)
  const __hdrs = rate_limit.rate_limit_headers(__rl_api_public.max, __rl.remaining, __rl.reset_ms)

  if (!__rl.allowed) {
    return {
      ok      : false,
      response: NextResponse.json(
        models.err_response('Rate limit exceeded', 'RATE_LIMIT'),
        { status: 429, headers: __hdrs },
      ),
    }
  }

  const __sub = await verify_cookie(req)
  if (!__sub) {
    return {
      ok      : false,
      response: NextResponse.json(
        models.err_response('Missing or invalid credentials', 'UNAUTHORIZED'),
        { status: 401, headers: __hdrs },
      ),
    }
  }

  // - ban gate parity with api_key_gate. cookie auth was previously a JWT-only check that never  - \\
  // - re-validated accounts.status, so a banned account kept full dashboard access for the full   - \\
  // - refresh TTL. cached via Redis 60s; invalidated by admin (un)ban so the new status applies     - \\
  // - within seconds.                                                                                - \\
  if (await is_account_banned_cached(__sub)) {
    return { ok: false, response: account_banned_response(__hdrs) }
  }

  if (access) {
    try {
      const workspace = access.project_id
        ? (await require_project_permission(req, access.project_id, access.permission)).context
        : await require_workspace_permission(req, access.permission)
      return { ok: true, account_id: workspace.owner_id, hdrs: __hdrs, via: 'cookie', workspace }
    } catch (error) {
      if (error instanceof workspace_access_error) {
        return {
          ok      : false,
          response: NextResponse.json(models.err_response(error.message, error.code), { status: error.status, headers: __hdrs }),
        }
      }
      return {
        ok      : false,
        response: NextResponse.json(models.err_response('Workspace authorization failed', 'INTERNAL_ERROR'), { status: 500, headers: __hdrs }),
      }
    }
  }

  return { ok: true, account_id: __sub, hdrs: __hdrs, via: 'cookie' }

}
