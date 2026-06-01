import { http_client, auth_header, api_envelope }      from '@integrations/api/_http'

// - GET /api/v3/projects/:project_uuid/users/:identifier/keys — list EVERY key a user holds in this  - \\
// -  project. when identifier is a discord_id this returns all of their keys (powers the panel key-    - \\
// -  selector once allow_multiple_keys is on); a user_id / script_key resolves to a single row.        - \\

export interface user_key_summary {
  user_id        : string
  user_key       : string
  status         : string
  key_expire     : number | null
  key_note       : string | null
  note           : string | null
  fingerprint_set: boolean
  created_at     : string          // - ISO timestamptz; when the key row was created (whitelist/redeem) - \\
}

export interface user_keys_payload {
  keys : user_key_summary[]
  total: number
}

/**
 * @description GET /api/v3/projects/:project_uuid/users/:identifier/keys — every key the user holds.
 *   identifier is usually a discord_id (panel flow); always returns an array (empty when none).
 * @param {string} api_key
 * @param {string} project_uuid
 * @param {string} identifier
 * @returns {Promise<user_key_summary[]>}
 */
export async function user_keys(

  api_key     : string,
  project_uuid: string,
  identifier  : string,

): Promise<user_key_summary[]> {

  const r = await http_client().get<api_envelope<user_keys_payload>>(
    `/api/v3/projects/${project_uuid}/users/${encodeURIComponent(identifier)}/keys`,
    { headers: auth_header(api_key) },
  )
  return r.data.data?.keys ?? []

}
