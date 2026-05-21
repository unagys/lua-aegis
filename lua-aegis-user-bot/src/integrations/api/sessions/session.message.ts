import { http_client, auth_header, api_envelope } from '@integrations/api/_http'

// - POST /api/v3/projects/:project_uuid/sessions/:session_id/message — toast ONE specific session.  - \\
// -  enqueues the toast; loader picks it up on the next heartbeat (~20s).                             - \\

/**
 * @description POST /api/v3/projects/:project_uuid/sessions/:session_id/message
 * @param {string} api_key
 * @param {string} project_uuid
 * @param {string} session_id
 * @param {string} payload
 * @returns {Promise<{ queued: boolean }>}
 */
export async function session_message(

  api_key     : string,
  project_uuid: string,
  session_id  : string,
  payload     : string,

): Promise<{ queued: boolean }> {

  const r = await http_client().post<api_envelope<{ queued: boolean }>>(
    `/api/v3/projects/${project_uuid}/sessions/${session_id}/message`,
    { payload },
    { headers: auth_header(api_key) },
  )
  return r.data.data!

}
