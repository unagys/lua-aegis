import { http_client, auth_header, api_envelope } from '@integrations/api/_http'

// - PATCH /api/v3/projects/:project_uuid/users — update note / expiry on a script_key. caller looks - \\
// -  up the user's current script_key first (via user_get) since the dashboard keys updates by         - \\
// -  script_key, not discord_id. used by the /whitelist failure → Edit User flow.                      - \\

/**
 * @description PATCH /api/v3/projects/:project_uuid/users — update note/expiry on a script_key.
 * @param {string} api_key
 * @param {string} project_uuid
 * @param {{ script_key: string; note?: string; expire_time?: string | number }} body
 * @returns {Promise<{ success: boolean; message: string; user_data: unknown }>}
 */
export async function users_patch(

  api_key     : string,
  project_uuid: string,
  body        : { script_key: string; note?: string; expire_time?: string | number },

): Promise<{ success: boolean; message: string; user_data: unknown }> {

  const r = await http_client().patch<api_envelope<{ success: boolean; message: string; user_data: unknown }>>(
    `/api/v3/projects/${project_uuid}/users`,
    body,
    { headers: auth_header(api_key) },
  )
  return r.data.data!

}
