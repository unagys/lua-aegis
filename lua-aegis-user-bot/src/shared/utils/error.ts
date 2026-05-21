import axios from 'axios'

// - error message extraction — pulls human-readable text out of axios / generic Error / unknown. - \\

/**
 * @description normalize any thrown value into a short user-facing string.
 *   axios errors → server response error/message, otherwise Error.message, otherwise stringified.
 * @param {unknown} err
 * @returns {string}
 */
export function extract_err_msg(err: unknown): string {

  if (axios.isAxiosError(err)) {
    const __status = err.response?.status
    const __body   = err.response?.data as { error?: string; message?: string; code?: string } | undefined
    const __msg    = __body?.error ?? __body?.message
    if (__msg)    return __status ? `[${__status}] ${__msg}` : __msg
    if (__status) return `HTTP ${__status}`
    if (err.code) return `network error: ${err.code}`
    return err.message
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
