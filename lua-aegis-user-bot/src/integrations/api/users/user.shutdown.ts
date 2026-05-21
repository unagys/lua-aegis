import { http_client, auth_header, api_envelope } from '@integrations/api/_http'

// - POST /api/v3/projects/:project_uuid/users/:identifier/shutdown?message=... — sync kill of ALL    - \\
// -  active sessions for the resolved user. server polls the per-session terminate ack for up to 25s, - \\
// -  so this call can take a while; we bump the per-call axios timeout to 30s.                        - \\

export interface user_shutdown_payload {
  success      : boolean
  message      : string
  terminated   : number
  pending      : number
  elapsed_time : number   // - milliseconds -\\
}

/**
 * @description POST /api/v3/projects/:project_uuid/users/:identifier/shutdown?message=...
 *   sync — kills ALL active sessions for the user; up to 25s wait. response carries terminated/pending/elapsed.
 * @param {string} api_key
 * @param {string} project_uuid
 * @param {string} identifier
 * @param {string} [message] - optional pre-shutdown toast text
 * @returns {Promise<user_shutdown_payload>}
 */
export async function user_shutdown(

  api_key     : string,
  project_uuid: string,
  identifier  : string,
  message     : string | undefined,

): Promise<user_shutdown_payload> {

  const __qs = message && message.trim().length > 0 ? `?message=${encodeURIComponent(message)}` : ''
  const r    = await http_client().post<api_envelope<user_shutdown_payload>>(
    `/api/v3/projects/${project_uuid}/users/${encodeURIComponent(identifier)}/shutdown${__qs}`,
    {},
    { headers: auth_header(api_key), timeout: 30_000 },
  )
  return r.data.data!

}
