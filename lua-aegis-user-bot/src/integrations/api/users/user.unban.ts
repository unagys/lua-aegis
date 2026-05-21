import { http_client, auth_header, api_envelope } from '@integrations/api/_http'

// - POST /api/v3/projects/:project_uuid/users/:identifier/unban — identifier-flexible unban.        - \\
// -  restores status='active' (or 'no_hwid' when fingerprint is null) AND removes the orphaned       - \\
// -  banned_hwids row so the same machine can /v9/init again. idempotent: unbanning a non-banned     - \\
// -  row returns already:true with no DB write.                                                       - \\

export interface user_unban_payload {
  unbanned: boolean
  already : boolean   // - true when the user was already unbanned (no-op) -\\
  user_id : string
}

/**
 * @description POST /api/v3/projects/:project_uuid/users/:identifier/unban
 *   identifier-flexible unban; restores status + removes orphaned banned_hwid gate.
 * @param {string} api_key
 * @param {string} project_uuid
 * @param {string} identifier - discord_id, script_key, or user_id
 * @returns {Promise<user_unban_payload>}
 */
export async function user_unban(

  api_key     : string,
  project_uuid: string,
  identifier  : string,

): Promise<user_unban_payload> {

  const r = await http_client().post<api_envelope<user_unban_payload>>(
    `/api/v3/projects/${project_uuid}/users/${encodeURIComponent(identifier)}/unban`,
    {},
    { headers: auth_header(api_key) },
  )
  return r.data.data!

}
