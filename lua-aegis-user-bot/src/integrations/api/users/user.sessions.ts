import { http_client, auth_header, api_envelope } from '@integrations/api/_http'

// - GET /api/v3/projects/:project_uuid/users/:identifier/sessions — identifier-flexible active        - \\
// -  session list. response is a flat array (one session per row); each row carries enriched metadata - \\
// -  resolved server-side: place_name, script_name+version, hwid_hash, ip_hash, roblox username +     - \\
// -  avatar URL.                                                                                       - \\
// - the session shape is shared with user.get.ts (which inlines it on user_data fetches).              - \\

export interface enriched_session {
  session_id        : string
  place_id          : string | null
  place_name       ?: string | null
  expires_at        : number
  executions        : number
  started           : boolean
  script_id        ?: string | null
  script_name      ?: string | null
  script_version   ?: string | null
  hwid_hash        ?: string | null
  ip_hash          ?: string | null
  metadata         ?: Record<string, unknown> | null
  roblox_username  ?: string | null
  roblox_avatar_url?: string | null
  created_at       ?: string
}

export interface user_sessions_payload {
  user_id : string
  sessions: enriched_session[]
}

/**
 * @description GET /api/v3/projects/:project_uuid/users/:identifier/sessions
 *   identifier-flexible session list. response shape: a flat sessions[] with enriched metadata.
 * @param {string} api_key
 * @param {string} project_uuid
 * @param {string} identifier - discord_id, script_key, or user_id
 * @returns {Promise<user_sessions_payload>}
 */
export async function user_sessions(

  api_key     : string,
  project_uuid: string,
  identifier  : string,

): Promise<user_sessions_payload> {

  const r = await http_client().get<api_envelope<user_sessions_payload>>(
    `/api/v3/projects/${project_uuid}/users/${encodeURIComponent(identifier)}/sessions`,
    { headers: auth_header(api_key) },
  )
  return r.data.data!

}
