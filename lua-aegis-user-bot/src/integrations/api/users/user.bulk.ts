import { http_client, auth_header, api_envelope } from '@integrations/api/_http'

// - POST /api/v3/projects/:project_uuid/users — bulk-discord whitelist (body has discord_ids[]).    - \\
// -  partial-success endpoint: returns generated[] + skipped[] (per-discord skip reasons). used by    - \\
// -  /mass_whitelist's role-based whitelist flow.                                                     - \\

export interface users_post_bulk_payload {
  success  : boolean
  message  : string
  generated: Array<{ discord_id: string; generated_key: string; key_expire: number | null }>
  skipped  : Array<{ discord_id: string; reason: string }>
}

/**
 * @description POST /api/v3/projects/:project_uuid/users — bulk whitelist (body has discord_ids[]).
 * @param {string} api_key
 * @param {string} project_uuid
 * @param {{ discord_ids: string[]; note?: string; expire_time?: string | number }} body
 * @returns {Promise<users_post_bulk_payload>}
 */
export async function users_post_bulk(

  api_key     : string,
  project_uuid: string,
  body        : { discord_ids: string[]; note?: string; expire_time?: string | number },

): Promise<users_post_bulk_payload> {

  const r = await http_client().post<api_envelope<users_post_bulk_payload>>(
    `/api/v3/projects/${project_uuid}/users`,
    body,
    { headers: auth_header(api_key) },
  )
  return r.data.data!

}
