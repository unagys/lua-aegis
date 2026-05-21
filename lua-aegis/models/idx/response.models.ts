// - API response helpers and types - \\

export interface api_response<T = unknown> {
  success   : boolean
  data     ?: T
  message  ?: string
  error    ?: string
  code     ?: string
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
 * @param {string} error
 * @param {string} [code] - HTTP status code or symbolic code string
 * @returns {api_response<never>}
 */
export function err_response(error: string, code?: string): api_response<never> {
  return { success: false, error, code, requestid: crypto.randomUUID() }
}
