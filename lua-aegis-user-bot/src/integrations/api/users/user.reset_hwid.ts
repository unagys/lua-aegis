import { http_client, auth_header, api_envelope } from '@integrations/api/_http'

// - POST /api/v3/projects/:project_uuid/users/:identifier/reset-hwid — clear stored HWID. on        - \\
// -  `reset:false` + `no_hwid_yet:true` the buyer redeemed but never executed the loader, so there's  - \\
// -  no fingerprint to clear. shared by /force_resethwid (admin) and the panel's Reset HWID button.    - \\

export interface reset_hwid_payload {
  reset       : boolean
  user_id     : string | null
  no_hwid_yet?: boolean
}

/**
 * @description POST /api/v3/projects/:project_uuid/users/:identifier/reset-hwid
 *   identifier-flexible HWID reset. on `reset:false` + `no_hwid_yet:true` the buyer redeemed but
 *   never executed the loader, so there's no HWID to clear.
 * @param {string} api_key
 * @param {string} project_uuid
 * @param {string} identifier - discord_id, script_key, or user_id
 * @returns {Promise<reset_hwid_payload>}
 */
export async function reset_hwid(

  api_key     : string,
  project_uuid: string,
  identifier  : string,

): Promise<reset_hwid_payload> {

  const r = await http_client().post<api_envelope<reset_hwid_payload>>(
    `/api/v3/projects/${project_uuid}/users/${encodeURIComponent(identifier)}/reset-hwid`,
    {},
    { headers: auth_header(api_key) },
  )
  return r.data.data!

}
