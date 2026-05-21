import { http_client, auth_header, api_envelope } from '@integrations/api/_http'

// - POST /api/v3/projects/:project_uuid/sessions/:session_id/shutdown — kill ONE specific session   - \\
// -  by id (not all of a user's sessions — that's user.shutdown.ts). returns boolean ack of force-    - \\
// -  expire. used by per-session admin actions and the panel's individual session controls.            - \\

/**
 * @description POST /api/v3/projects/:project_uuid/sessions/:session_id/shutdown
 * @param {string} api_key
 * @param {string} project_uuid
 * @param {string} session_id
 * @returns {Promise<{ shutdown: boolean }>}
 */
export async function session_shutdown(

  api_key     : string,
  project_uuid: string,
  session_id  : string,

): Promise<{ shutdown: boolean }> {

  const r = await http_client().post<api_envelope<{ shutdown: boolean }>>(
    `/api/v3/projects/${project_uuid}/sessions/${session_id}/shutdown`,
    {},
    { headers: auth_header(api_key) },
  )
  return r.data.data!

}
