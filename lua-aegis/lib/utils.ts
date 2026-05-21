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

/**
 * @description reads the __csrf_token__ cookie value, returns null if absent or running on the server.
 * @returns {string | null}
 */
function __read_csrf_cookie(): string | null {

  if (typeof document === 'undefined') return null
  const match = document.cookie.match(/(?:^|;\s*)__csrf_token__=([^;]+)/)
  return match ? decodeURIComponent(match[1]) : null

}

/**
 * @description peek at a 403 response and, if the body is the canonical "Invalid CSRF token"
 *   shape the server returns when the double-submit token mismatches OR expires, force a sign-out
 *   + /login redirect across the dashboard. matches both "Invalid CSRF token" and the "expired"
 *   variants the middleware can emit. the response is cloned so the caller can still read it.
 * @param {Response} res
 * @returns {Promise<void>}
 */
async function __maybe_handle_csrf_revoke(res: Response): Promise<void> {

  if (res.status !== 403)        return
  if (__csrf_revoke_in_flight)   return
  if (typeof window === 'undefined') return

  type __csrf_err = { success?: boolean; __error?: string; ______code?: string | number }
  let body: __csrf_err | null = null
  try {
    body = await res.clone().json() as __csrf_err
  } catch {
    return
  }
  if (!body || body.success !== false) return
  // - match any CSRF-related rejection: "Invalid CSRF token", "CSRF token expired", etc. - \\
  const __err = (body.__error ?? '').toLowerCase()
  if (!__err.includes('csrf')) return

  __csrf_revoke_in_flight = true

  // - clear the cached session immediately so any in-flight reads don't render stale state - \\
  try { window.localStorage.removeItem(__SESSION_LS_KEY) } catch { /* private mode / quota */ }

  // - hit sign-out so the auth cookies are cleared on the server side too. fire-and-forget; - \\
  // - even if it fails the redirect still gets us off the page.                              - \\
  // - this call goes through the patched fetch but bails the revoke check via the in-flight guard - \\
  try {
    await fetch('/api/v3/auth/sign-out', { method: 'POST', credentials: 'same-origin' })
  } catch { /* network down — redirect anyway */ }

  window.location.href = '/login'

}

// - install a one-time fetch interceptor on the client so EVERY request — csrf_fetch, plain fetch, - \\
// - 3rd-party libraries — passes through the CSRF revoke check before its response reaches the caller. - \\
// - this is what makes the auto-logout work on /details, /users, and any future endpoint without code changes. - \\
if (typeof window !== 'undefined') {
  const __w = window as unknown as { __csrf_fetch_patched__?: boolean }
  if (!__w.__csrf_fetch_patched__) {
    const __orig_fetch = window.fetch.bind(window)
    window.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      const res = await __orig_fetch(input, init)
      await __maybe_handle_csrf_revoke(res)
      return res
    }
    __w.__csrf_fetch_patched__ = true
  }
}

/**
 * @description fetch wrapper that injects the x-csrf-token header on mutating requests so the server
 *   middleware's double-submit CSRF check passes. transparently passes through GET/HEAD/OPTIONS.
 *   the global fetch interceptor (installed above) handles the revoke detection on every response.
 * @param {RequestInfo | URL} input
 * @param {RequestInit}       init
 * @returns {Promise<Response>}
 */
export function csrf_fetch(input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> {

  const method = (init.method ?? 'GET').toUpperCase()

  if (__mutating_methods.has(method)) {
    const token   = __read_csrf_cookie()
    const headers = new Headers(init.headers ?? {})
    if (token) headers.set('x-csrf-token', token)
    return fetch(input, { ...init, headers, credentials: init.credentials ?? 'same-origin' })
  }

  return fetch(input, { ...init, credentials: init.credentials ?? 'same-origin' })

}
