import axios, { AxiosInstance } from 'axios'

// - shared http infrastructure for the lua-aegis api client. one axios singleton per process; every  - \\
// -  per-endpoint file under this folder imports `http_client` + `auth_header` from here so a single   - \\
// -  base URL / timeout / interceptor change applies to every call.                                     - \\
// - api_envelope<T> is the generic shape every dashboard response wraps results in. per-endpoint files - \\
// -  unwrap `r.data.data` when returning to callers.                                                   - \\

const __base_url = process.env.AEGIS_BASE_URL ?? 'http://localhost:3000'
const __timeout  = 12_000

let __client: AxiosInstance | null = null

/**
 * @description axios singleton — base URL, default headers, 12s timeout.
 * @returns {AxiosInstance}
 */
export function http_client(): AxiosInstance {

  if (!__client) {
    __client = axios.create({
      baseURL: __base_url,
      timeout: __timeout,
      headers: { 'Content-Type': 'application/json' },
    })
  }
  return __client

}

/**
 * @description build the per-request `Authorization: Bearer <api_key>` header object.
 * @param {string} api_key
 * @returns {Record<string, string>}
 */
export function auth_header(api_key: string): Record<string, string> {

  return { Authorization: `Bearer ${api_key}` }

}

// !!! SHARED RESPONSE ENVELOPE !!! \\

export interface api_envelope<T> {
  success: boolean
  data   ?: T
  error  ?: string
  code   ?: string
  message?: string
}
