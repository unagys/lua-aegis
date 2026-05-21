import { http_client, auth_header, api_envelope }      from '@integrations/api/_http'
import { enriched_session }                              from '@integrations/api/users/user.sessions'

// - GET /api/v3/projects/:project_uuid/users/:identifier — full user row + inline active sessions.  - \\
// -  identifier may be discord_id (17-20 digits), script_key (32 alnum), or user_id (UUID). server    - \\
// -  reports back which kind it resolved via `identifier.kind`.                                       - \\

export interface user_get_payload {
  success    : boolean
  identifier : { kind: 'user_id' | 'discord_id' | 'script_key'; raw: string }
  user_data  : {
    id              : string
    user_key        : string
    discord_id     ?: string | null
    status          : string
    total_executions: number
    key_expire     ?: number | null
    fingerprint    ?: string | null
    [k: string]    : unknown
  }
  sessions   : enriched_session[]
}

/**
 * @description GET /api/v3/projects/:project_uuid/users/:identifier — full user data + inline sessions.
 *   identifier may be discord_id (17-20 digits) | script_key (32 alnum) | user_id (UUID).
 * @param {string} api_key
 * @param {string} project_uuid
 * @param {string} identifier
 * @returns {Promise<user_get_payload>}
 */
export async function user_get(

  api_key     : string,
  project_uuid: string,
  identifier  : string,

): Promise<user_get_payload> {

  const r = await http_client().get<api_envelope<user_get_payload>>(
    `/api/v3/projects/${project_uuid}/users/${encodeURIComponent(identifier)}`,
    { headers: auth_header(api_key) },
  )
  return r.data.data!

}
