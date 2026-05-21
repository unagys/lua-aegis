import { http_client, auth_header, api_envelope } from '@integrations/api/_http'

// - POST /api/v3/projects/:project_uuid/users/:identifier/ban — identifier-flexible ban. flips     - \\
// -  status='banned' on the resolved user row, optionally storing ban_reason. NOT a delete (use      - \\
// -  users_delete_v3 for that). idempotent: re-banning an already-banned row returns already:true    - \\
// -  with no DB write.                                                                                - \\

export interface user_ban_payload {
  banned  : boolean
  already : boolean   // - true when the user was already banned (no-op) -\\
  user_id : string
}

/**
 * @description POST /api/v3/projects/:project_uuid/users/:identifier/ban
 *   identifier-flexible ban; sets status='banned' + stores optional ban_reason / ban_until.
 *   ban_until is a unix-seconds timestamp; omit / null = permanent. server clamps non-finite or
 *   non-positive values to permanent.
 * @param {string} api_key
 * @param {string} project_uuid
 * @param {string} identifier - discord_id, script_key, or user_id
 * @param {{ ban_reason?: string; ban_until?: number }} [body] - optional reason + expiry
 * @returns {Promise<user_ban_payload>}
 */
export async function user_ban(

  api_key     : string,
  project_uuid: string,
  identifier  : string,
  body        : { ban_reason?: string; ban_until?: number } = {},

): Promise<user_ban_payload> {

  const r = await http_client().post<api_envelope<user_ban_payload>>(
    `/api/v3/projects/${project_uuid}/users/${encodeURIComponent(identifier)}/ban`,
    body,
    { headers: auth_header(api_key) },
  )
  return r.data.data!

}
