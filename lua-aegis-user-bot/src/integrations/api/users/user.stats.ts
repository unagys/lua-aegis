import { http_client, auth_header, api_envelope } from '@integrations/api/_http'

// - GET /api/v3/projects/:project_uuid/users/:identifier/stats — identifier-flexible stats lookup.   - \\
// -  returns the curated bot-friendly shape (derived `fingerprint_set: bool`, `banned: bool`, plus    - \\
// -  `active_sessions` count). distinct from the raw user row that GET /users/{id} surfaces.           - \\

export interface user_stats_payload {
  stats: {
    user_id          : string
    status           : string
    total_executions : number
    total_resets     : number
    last_seen_at    ?: number | null
    last_executor   ?: string | null
    last_place_id   ?: string | null
    key_expire      ?: number | null
    fingerprint_set  : boolean
    key             ?: string | null
    last_reset_at   ?: number | null
    banned          ?: boolean
    ban_reason      ?: string | null
    user_note       ?: string | null
    active_sessions  : number
  }
}

/**
 * @description GET /api/v3/projects/:project_uuid/users/:identifier/stats
 *   identifier-flexible stats lookup; response also carries `active_sessions: number`.
 * @param {string} api_key
 * @param {string} project_uuid
 * @param {string} identifier - discord_id, script_key, or user_id
 * @returns {Promise<user_stats_payload>}
 */
export async function user_stats(

  api_key     : string,
  project_uuid: string,
  identifier  : string,

): Promise<user_stats_payload> {

  const r = await http_client().get<api_envelope<user_stats_payload>>(
    `/api/v3/projects/${project_uuid}/users/${encodeURIComponent(identifier)}/stats`,
    { headers: auth_header(api_key) },
  )
  return r.data.data!

}
