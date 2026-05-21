import { http_client, auth_header, api_envelope } from '@integrations/api/_http'

// - POST /api/v3/projects/:project_uuid/users — single-discord whitelist via the redesigned shape.  - \\
// -  generates a fresh script_key bound to the discord_id; returns the key + expiry. used by          - \\
// -  /whitelist's slash command.                                                                      - \\

export interface users_post_single_payload {
  success       : boolean
  message       : string
  generated_key : string
  key_expire    : number | null
  discord_id    : string | null
}

/**
 * @description POST /api/v3/projects/:project_uuid/users — single whitelist via redesigned shape.
 * @param {string} api_key
 * @param {string} project_uuid
 * @param {{ discord_id: string; note?: string; expire_time?: string | number }} body
 * @returns {Promise<users_post_single_payload>}
 */
export async function users_post_single(

  api_key     : string,
  project_uuid: string,
  body        : { discord_id: string; note?: string; expire_time?: string | number },

): Promise<users_post_single_payload> {

  const r = await http_client().post<api_envelope<users_post_single_payload>>(
    `/api/v3/projects/${project_uuid}/users`,
    body,
    { headers: auth_header(api_key) },
  )
  return r.data.data!

}
