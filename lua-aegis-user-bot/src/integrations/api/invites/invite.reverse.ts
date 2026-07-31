import { http_client, auth_header, api_envelope } from '@integrations/api/_http'

// - POST /api/v3/projects/:project_uuid/invites/reverse — report that an invited member left, was      - \\
// -  banned, or had their key pulled. the server reverses the attribution and claws the inviter's       - \\
// -  reward back when it is still inside the maturation window. idempotent server-side, so a duplicate  - \\
// -  Discord event costs nothing and the bot does not need to dedupe.                                   - \\

export type invite_reverse_reason = 'left_guild' | 'banned' | 'key_revoked' | 'manual'

export interface invite_reverse_payload {
  accepted: boolean
}

/**
 * @description POST an invite reversal for a departed or banned invitee.
 * @param {string} api_key
 * @param {string} project_uuid
 * @param {{ invitee_discord_id: string; reason: invite_reverse_reason }} body
 * @returns {Promise<invite_reverse_payload>}
 */
export async function reverse_invite(

  api_key     : string,
  project_uuid: string,
  body        : { invitee_discord_id: string; reason: invite_reverse_reason },

): Promise<invite_reverse_payload> {

  const r = await http_client().post<api_envelope<invite_reverse_payload>>(
    `/api/v3/projects/${project_uuid}/invites/reverse`,
    body,
    { headers: auth_header(api_key) },
  )
  return r.data.data!

}
