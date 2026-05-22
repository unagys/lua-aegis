import axios from 'axios'

// - error message extraction — pulls human-readable text out of axios / generic Error / unknown. - \\

// - L-8 fix: whitelist of dashboard error codes → user-facing copy. anything not in this map gets a - \\
// - generic "Internal error" + the requestid (if surfaced) so support can trace it. previously the   - \\
// - raw `data.error` string was echoed straight to Discord chat — any future internal detail (DB     - \\
// - error mentioning a column name, stack-trace fragment, etc.) would leak directly to the user.     - \\
const __KNOWN_CODE_COPY: Record<string, string> = {
  UNAUTHORIZED       : 'You\'re not authorized for that action.',
  FORBIDDEN          : 'You don\'t have permission to do that.',
  NOT_FOUND          : 'We couldn\'t find that — double-check the link or key.',
  VALIDATION         : 'That doesn\'t look right — please check your input and try again.',
  RATE_LIMIT         : 'Too many requests — please wait a moment and try again.',
  PLAN_LIMIT         : 'This action is blocked by your current plan limit.',
  PLAN_EXPIRED       : 'Your plan has expired — renew to continue.',
  ALREADY_HAS_KEY    : 'You already have a key for this script.',
  NO_SCRIPTS         : 'No scripts are configured for this server yet.',
  INVALID_STATE      : 'This action isn\'t available right now.',
  TOO_MANY_LOOKUPS   : 'Too many lookups — please try again later.',
}

/**
 * @description normalize any thrown value into a short user-facing string.
 *   axios errors → known-code copy from the whitelist, falling back to a generic message + the
 *   server-supplied requestid (when present) for support traceability. raw response bodies are
 *   NEVER echoed to the user — only known codes get specific copy.
 * @param {unknown} err
 * @returns {string}
 */
export function extract_err_msg(err: unknown): string {

  if (axios.isAxiosError(err)) {
    const __body      = err.response?.data as { code?: string; requestid?: string } | undefined
    const __code      = typeof __body?.code      === 'string' ? __body.code      : null
    const __requestid = typeof __body?.requestid === 'string' ? __body.requestid : null
    if (__code && __KNOWN_CODE_COPY[__code]) return __KNOWN_CODE_COPY[__code]
    return __requestid
      ? `Internal error (request id: ${__requestid})`
      : 'Internal error — please try again or contact support.'
  }

  if (err instanceof Error) return err.message
  if (typeof err === 'string') return err
  try { return JSON.stringify(err) } catch { return 'unknown error' }

}

/**
 * @description pull the dashboard's error code (e.g. `ALREADY_HAS_KEY`, `NO_SCRIPTS`, `NOT_FOUND`)
 *   out of the response envelope. callers branch on this to surface failure-specific copy.
 *   returns null when the error isn't an axios error or the body has no `code` field.
 * @param {unknown} err
 * @returns {string | null}
 */
export function extract_err_code(err: unknown): string | null {

  if (!axios.isAxiosError(err)) return null
  const __body = err.response?.data as { code?: string } | undefined
  return typeof __body?.code === 'string' ? __body.code : null

}

/**
 * @description debug-print full axios error context — only shown when NODE_ENV !== 'production'.
 * @param {string}  label
 * @param {unknown} err
 * @returns {void}
 */
export function debug_err(label: string, err: unknown): void {

  if (process.env.NODE_ENV === 'production') return

  if (axios.isAxiosError(err)) {
    console.log(`[ - ${label} - ] axios error:`, {
      status: err.response?.status,
      code  : err.code,
      body  : err.response?.data,
      url   : err.config?.url,
    })
    return
  }

  console.log(`[ - ${label} - ] error:`, err)

}
