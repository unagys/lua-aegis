import { http_client, auth_header, api_envelope } from '@integrations/api/_http'

// - GET /api/v3/projects/:project_uuid/users?limit=&offset= — paginated user list. cursor-style       - \\
// -  pagination via next_offset (null on the last page). caller passes back the cursor to fetch the    - \\
// -  next page.                                                                                        - \\

export interface users_list_payload {
  users      : Array<unknown>
  limit      : number
  offset     : number
  next_offset: number | null
}

/**
 * @description GET /api/v3/projects/:project_uuid/users?limit=&offset= — paginated user list.
 * @param {string} api_key
 * @param {string} project_uuid
 * @param {{ limit?: number; offset?: number }} query
 * @returns {Promise<users_list_payload>}
 */
export async function users_list(

  api_key     : string,
  project_uuid: string,
  query        : { limit?: number; offset?: number } = {},

): Promise<users_list_payload> {

  const __qs = new URLSearchParams()
  if (query.limit  !== undefined) __qs.set('limit',  String(query.limit))
  if (query.offset !== undefined) __qs.set('offset', String(query.offset))
  const __suffix = __qs.toString() ? `?${__qs.toString()}` : ''

  const r = await http_client().get<api_envelope<users_list_payload>>(
    `/api/v3/projects/${project_uuid}/users${__suffix}`,
    { headers: auth_header(api_key) },
  )
  return r.data.data!

}
