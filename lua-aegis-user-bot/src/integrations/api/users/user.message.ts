import { http_client, auth_header, api_envelope } from '@integrations/api/_http'

// - POST /api/v3/projects/:project_uuid/users/:identifier/message?title=...&message=... — sync toast - \\
// -  to ALL active sessions for the user. server enqueues each toast and waits up to 25s for delivery - \\
// -  acks; we bump the per-call timeout to 30s to cover that.                                          - \\

export interface user_message_payload {
  success      : boolean
  message      : string
  delivered    : number
  pending      : number
  elapsed_time : number
}

/**
 * @description POST /api/v3/projects/:project_uuid/users/:identifier/message?title=...&message=...
 *   sync — toasts ALL active sessions; up to 25s wait. `message` query is required, `title` optional.
 * @param {string} api_key
 * @param {string} project_uuid
 * @param {string} identifier
 * @param {{ title?: string; message: string }} body
 * @returns {Promise<user_message_payload>}
 */
export async function user_message(

  api_key     : string,
  project_uuid: string,
  identifier  : string,
  body        : { title?: string; message: string },

): Promise<user_message_payload> {

  const __qs = new URLSearchParams()
  if (body.title) __qs.set('title', body.title)
  __qs.set('message', body.message)

  const r = await http_client().post<api_envelope<user_message_payload>>(
    `/api/v3/projects/${project_uuid}/users/${encodeURIComponent(identifier)}/message?${__qs.toString()}`,
    {},
    { headers: auth_header(api_key), timeout: 30_000 },
  )
  return r.data.data!

}
