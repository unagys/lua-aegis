import { http_client, auth_header, api_envelope } from '@integrations/api/_http'

// - GET /api/v3/projects/:project_uuid/analytics?period=24h|7d|30d — aggregated project metrics over - \\
// -  the chosen window. shape varies per period and is intentionally returned as a Record<string,      - \\
// -  unknown> until specific consumers stabilize what they need.                                        - \\

/**
 * @description GET /api/v3/projects/:project_uuid/analytics?period=24h|7d|30d
 * @param {string} api_key
 * @param {string} project_uuid
 * @param {'24h' | '7d' | '30d'} period
 * @returns {Promise<Record<string, unknown>>}
 */
export async function project_analytics(

  api_key     : string,
  project_uuid: string,
  period      : '24h' | '7d' | '30d' = '7d',

): Promise<Record<string, unknown>> {

  const r = await http_client().get<api_envelope<Record<string, unknown>>>(
    `/api/v3/projects/${project_uuid}/analytics?period=${period}`,
    { headers: auth_header(api_key) },
  )
  return r.data.data!

}
