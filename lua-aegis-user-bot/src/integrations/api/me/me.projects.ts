import { http_client, auth_header, api_envelope } from '@integrations/api/_http'

// - GET /api/v3/me/projects — list every project on the bound account, with each project's scripts.  - \\
// -  drives the project picker in slash commands and the auto-pick branch when the account has just   - \\
// -  one project.                                                                                     - \\

export interface me_projects_payload {
  projects: Array<{
    uuid        : string
    name        : string
    description : string | null
    scripts     : Array<{ uuid: string; name: string; version: string }>
    user_count ?: number
  }>
}

/**
 * @description GET /api/v3/me/projects — list owner's projects + scripts.
 * @param {string} api_key
 * @returns {Promise<me_projects_payload>}
 */
export async function me_projects(api_key: string): Promise<me_projects_payload> {

  const r = await http_client().get<api_envelope<me_projects_payload>>(
    '/api/v3/me/projects',
    { headers: auth_header(api_key) },
  )
  return r.data.data!

}
