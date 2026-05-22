import { clsx, type ClassValue } from "clsx"
import { twMerge } from "tailwind-merge"

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

const __mutating_methods = new Set(['POST', 'PUT', 'PATCH', 'DELETE'])

// - localStorage key the layout/session module uses to cache the discord user; we wipe it on revoke - \\
const __SESSION_LS_KEY = '__atmc__dc-user'

// - prevents N concurrent revoke responses from each kicking off their own sign-out + redirect - \\
let __csrf_revoke_in_flight = false

// !!! PR-2: CSRF token via header (memory-stored, NOT cookie) !!! \\
// - server returns X-CSRF-Token on sign-in / refresh / /auth/me. we capture it from response       - \\
// - headers and stash in this module-scoped variable. mutating requests echo it via x-csrf-token    - \\
// - request header. cookie-based double-submit was retired because a Domain=.luaegis.net CSRF        - \\
// - cookie would leak the token to ads/loader subdomains. memory storage = ephemeral (gone on tab    - \\
// - close, never persisted to localStorage) so XSS gets one shot, not perpetual access.               - \\
let __csrf_memory_token: string | null = null

/**
 * @description capture rotated X-CSRF-Token from a response. server rotates on every /auth/me poll
 *   (15min TTL) so this fires often.
 * @param {Response} res
 * @returns {void}
 */
function __capture_csrf_from_response(res: Response): void {

  // - header names are case-insensitive; Response.headers.get normalizes. - \\
  const __t = res.headers.get('x-csrf-token')
  if (__t && __t.length > 0) __csrf_memory_token = __t

}

/**
 * @description return the current in-memory CSRF token, or null if /auth/me hasn't issued one yet.
 *   exported for cases that need to inspect the token (e.g. opening a WebSocket with token in query).
 * @returns {string | null}
 */
export function get_csrf_token(): string | null {

  return __csrf_memory_token

}

/**
 * @description peek at a 403 response and, if the body is the canonical "Invalid CSRF token"
 *   shape the server returns when the token is missing OR expired, force a sign-out + /login
 *   redirect across the dashboard. matches the v3 envelope (error: 'Invalid CSRF token'). the
 *   response is cloned so the caller can still read it.
 * @param {Response} res
 * @returns {Promise<void>}
 */
async function __maybe_handle_csrf_revoke(res: Response): Promise<void> {

  if (res.status !== 403)        return
  if (__csrf_revoke_in_flight)   return
  if (typeof window === 'undefined') return

  // - v3 envelope shape: { success, error, code, requestid }. older deploys may still emit the      - \\
  // - legacy mangled keys (__error / ______code) during transition; check both.                     - \\
  type __csrf_err = { success?: boolean; error?: string; __error?: string; code?: string | number; ______code?: string | number }
  let body: __csrf_err | null = null
  try {
    body = await res.clone().json() as __csrf_err
  } catch {
    return
  }
  if (!body || body.success !== false) return
  const __err = ((body.error ?? body.__error) ?? '').toLowerCase()
  if (!__err.includes('csrf')) return

  __csrf_revoke_in_flight = true

  // - clear the cached session immediately so any in-flight reads don't render stale state - \\
  try { window.localStorage.removeItem(__SESSION_LS_KEY) } catch { /* private mode / quota */ }

  // - drop the in-memory CSRF too so subsequent requests don't reuse a token that's already - \\
  // - been rejected by the server.                                                            - \\
  __csrf_memory_token = null

  // - hit sign-out so the auth cookies are cleared on the server side too. fire-and-forget; - \\
  // - even if it fails the redirect still gets us off the page.                              - \\
  try {
    await fetch('/api/v3/auth/sign-out', { method: 'POST', credentials: 'include' })
  } catch { /* network down — redirect anyway */ }

  window.location.href = '/login'

}

// - install a one-time fetch interceptor on the client so EVERY response — csrf_fetch, plain fetch,    - \\
// - 3rd-party libraries — captures X-CSRF-Token rotations AND runs the CSRF revoke check before its     - \\
// - response reaches the caller. this is what makes the auto-logout + token rotation work without code  - \\
// - changes per call site.                                                                               - \\
if (typeof window !== 'undefined') {
  const __w = window as unknown as { __csrf_fetch_patched__?: boolean }
  if (!__w.__csrf_fetch_patched__) {
    const __orig_fetch = window.fetch.bind(window)
    window.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      const res = await __orig_fetch(input, init)
      __capture_csrf_from_response(res)
      await __maybe_handle_csrf_revoke(res)
      return res
    }
    __w.__csrf_fetch_patched__ = true
  }
}

/**
 * @description fetch wrapper that injects the x-csrf-token header on mutating requests. on cross-
 *   subdomain calls (e.g. dashboard JS at luaegis.net → api.luaegis.net) you MUST set credentials
 *   to 'include' so cookies travel; default 'include' here keeps every caller covered. the global
 *   fetch interceptor (installed above) handles token rotation + revoke detection on every response.
 * @param {RequestInfo | URL} input
 * @param {RequestInit}       init
 * @returns {Promise<Response>}
 */
export function csrf_fetch(input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> {

  const method = (init.method ?? 'GET').toUpperCase()

  if (__mutating_methods.has(method)) {
    const headers = new Headers(init.headers ?? {})
    if (__csrf_memory_token) headers.set('x-csrf-token', __csrf_memory_token)
    return fetch(input, { ...init, headers, credentials: init.credentials ?? 'include' })
  }

  return fetch(input, { ...init, credentials: init.credentials ?? 'include' })

}
