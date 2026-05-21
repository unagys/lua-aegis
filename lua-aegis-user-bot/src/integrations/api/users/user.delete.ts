import { http_client, auth_header, api_envelope } from '@integrations/api/_http'

// - DELETE /api/v3/projects/:project_uuid/users — true-delete the user row (claimed → user row,      - \\
// -  unclaimed → key row). NOT a ban — buyer can be re-whitelisted with a fresh key later.            - \\
// -  caller looks up the script_key first via user_get, since the dashboard keys deletes by           - \\
// -  script_key. used by /un_whitelist; for permanent ban use the legacy unwhitelist (user.ban.ts).    - \\

/**
 * @description DELETE /api/v3/projects/:project_uuid/users — delete (claimed → user row, unclaimed → key row).
 * @param {string} api_key
 * @param {string} project_uuid
 * @param {{ script_key: string }} body
 * @returns {Promise<{ success: boolean; message: string }>}
 */
export async function users_delete_v3(

  api_key     : string,
  project_uuid: string,
  body        : { script_key: string },

): Promise<{ success: boolean; message: string }> {

  // - axios.delete sends body via `data` config option; some servers reject DELETE-with-body, but    -\\
  // -  the lua-aegis dashboard accepts it.                                                             -\\
  const r = await http_client().delete<api_envelope<{ success: boolean; message: string }>>(
    `/api/v3/projects/${project_uuid}/users`,
    { headers: auth_header(api_key), data: body },
  )
  return r.data.data!

}
