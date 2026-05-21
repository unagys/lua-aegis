import { http_client, auth_header, api_envelope } from '@integrations/api/_http'

// - POST /api/v3/projects/:project_uuid/users/redeem — claim a script_key for a discord user. moves  - \\
// -  the key from unused_keys → users (if unredeemed) or binds discord_id on a pre-existing row (if   - \\
// -  the key already lives in users). discord username + avatar are now resolved server-side via the  - \\
// -  cached /api/v3/discord/user/details core, so the bot only sends discord_id + key.                 - \\

export interface redeem_payload {
  redeemed   : boolean
  stage      : string
  user_id   ?: string
  key       ?: string
  key_note  ?: string | null
  key_expire?: number | null
}

/**
 * @description POST /api/v3/projects/:project_uuid/users/redeem — bind discord_id to a key.
 *   server resolves discord username + avatar internally; no pass-through needed.
 * @param {string} api_key
 * @param {string} project_uuid
 * @param {{ discord_id: string; key: string }} body
 * @returns {Promise<redeem_payload>}
 */
export async function redeem(

  api_key     : string,
  project_uuid: string,
  body        : { discord_id: string; key: string },

): Promise<redeem_payload> {

  const r = await http_client().post<api_envelope<redeem_payload>>(
    `/api/v3/projects/${project_uuid}/users/redeem`,
    body,
    { headers: auth_header(api_key) },
  )
  return r.data.data!

}
