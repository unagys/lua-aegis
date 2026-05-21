import { http_client, auth_header, api_envelope } from '@integrations/api/_http'

// - GET /api/v3/projects/:project_uuid/users/get_sessions?discord_id=... — query-string alias path  - \\
// -  for clients that prefer a flat endpoint over /users/{identifier}/sessions. nested response shape  - \\
// -  (sessions[i].session_data) — distinct from user.sessions.ts which is flat-per-row.                 - \\

/**
 * @description GET /api/v3/projects/:project_uuid/users/get_sessions?discord_id=... — query-string alias.
 *   thin wrapper around the §1.4 alias path; same shape as the by-discord legacy but
 *   identifier-flexible.
 * @param {string} api_key
 * @param {string} project_uuid
 * @param {string} identifier - discord_id, script_key, or user_id
 * @returns {Promise<{ user_id: string; sessions: Array<{ session_id: string; session_data: Record<string, unknown> }> }>}
 */
export async function user_get_sessions(

  api_key     : string,
  project_uuid: string,
  identifier  : string,

): Promise<{ user_id: string; sessions: Array<{ session_id: string; session_data: Record<string, unknown> }> }> {

  const r = await http_client().get<api_envelope<{ user_id: string; sessions: Array<{ session_id: string; session_data: Record<string, unknown> }> }>>(
    `/api/v3/projects/${project_uuid}/users/get_sessions?discord_id=${encodeURIComponent(identifier)}`,
    { headers: auth_header(api_key) },
  )
  return r.data.data!

}
