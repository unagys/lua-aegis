import axios from 'axios'

// - error message extraction helpers - \\

/**
 * @description extract a human-readable message from any thrown value,
 *   including axios HTTP errors (reads server response body)
 * @param {unknown} err
 * @returns {string}
 */
export function extract_err_msg(err: unknown): string {

  if (axios.isAxiosError(err)) {
    // - no response at all: network/connection error - \\
    if (!err.response) return `network error: ${err.message || err.code || 'no response'}`

    const data   = err.response.data as Record<string, unknown> | undefined
    const status = err.response.status

    if (typeof data?.message === 'string' && data.message) return `[${status}] ${data.message}`
    if (typeof data?.error   === 'string' && data.error)   return `[${status}] ${data.error}`

    return `HTTP ${status}`
  }

  if (err instanceof Error) return err.message || 'unknown error'
  return String(err)

}

/**
 * @description log a full axios error to console for debugging
 * @param {string} label
 * @param {unknown} err
 * @returns {void}
 */
export function debug_err(label: string, err: unknown): void {

  if (axios.isAxiosError(err)) {
    console.log(`[ - ${label} - ] status: ${err.response?.status ?? 'no response'} | code: ${err.code ?? '-'} | message: ${err.message}`)
    if (err.response?.data) console.log(`[ - ${label} - ] response body: ${JSON.stringify(err.response.data)}`)
    return
  }

  console.log(`[ - ${label} - ] ${String(err)}`)

}
