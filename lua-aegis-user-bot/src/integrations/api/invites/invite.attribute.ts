import { http_client, auth_header, api_envelope } from '@integrations/api/_http'

// - POST /api/v3/projects/:project_uuid/invites/attribute — report a freshly-joined member + the invite - \\
// -  code they used. the server resolves the inviter from invite_links and applies all anti-abuse gates. - \\

export interface invite_attribute_payload {
  attributed: boolean
  reason    ?: string
}

/**
 * @description POST the invite-join attribution for a new member.
 * @param {string} api_key
 * @param {string} project_uuid
 * @param {{ invitee_discord_id: string; invite_code: string }} body
 * @returns {Promise<invite_attribute_payload>}
 */
export async function attribute_invite(

  api_key     : string,
  project_uuid: string,
  body        : { invitee_discord_id: string; invite_code: string },

): Promise<invite_attribute_payload> {

  const r = await http_client().post<api_envelope<invite_attribute_payload>>(
    `/api/v3/projects/${project_uuid}/invites/attribute`,
    body,
    { headers: auth_header(api_key) },
  )
  return r.data.data!

}
