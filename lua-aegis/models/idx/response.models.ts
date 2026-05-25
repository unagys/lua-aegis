// - API response helpers and types - \\

export interface api_response<T = unknown> {
  success   : boolean
  data     ?: T
  message  ?: string
  error    ?: string
  code     ?: string
  // - structured per-error payload (e.g. syntax diagnostics: source_line / column / context). - \\
  // - opt-in; helpers that don't pass it leave the field absent so existing wire shapes don't change. - \\
  details  ?: unknown
  requestid: string
}

/**
 * @description build a successful API response with an auto-generated request ID
 * @param {T} data
 * @returns {api_response<T>}
 */
export function ok_response<T>(data: T): api_response<T> {
  return { success: true, data, requestid: crypto.randomUUID() }
}

/**
 * @description build a successful message-only API response with an auto-generated request ID
 * @param {string} message
 * @returns {api_response<never>}
 */
export function msg_response(message: string): api_response<never> {
  return { success: true, message, requestid: crypto.randomUUID() }
}

/**
 * @description build an error API response with an auto-generated request ID
 * @param {string}  error    - human-readable message surfaced to UIs
 * @param {string}  [code]   - HTTP status code or symbolic code string (e.g. 'SCRIPT_SYNTAX')
 * @param {unknown} [details]- structured per-error payload (e.g. { source_line, column, context })
 * @returns {api_response<never>}
 */
export function err_response(error: string, code?: string, details?: unknown): api_response<never> {
  return { success: false, error, code, details, requestid: crypto.randomUUID() }
}
