import { http_client, auth_header, api_envelope } from '@integrations/api/_http'

// - GET /api/v3/projects/:project_uuid/webhooks — read the project's three webhook slots (exec       - \\
// -  logs, alert logs, deploy logs). null on each slot means unconfigured.                             - \\

export interface project_webhooks_payload {
  project_id     : string
  exec_logs_wh   : string | null
  alert_logs_wh  : string | null
  deploy_logs_wh : string | null
}

/**
 * @description GET /api/v3/projects/:project_uuid/webhooks — read the three webhook URL slots.
 * @param {string} api_key
 * @param {string} project_uuid
 * @returns {Promise<project_webhooks_payload>}
 */
export async function project_webhooks_get(

  api_key     : string,
  project_uuid: string,

): Promise<project_webhooks_payload> {

  const r = await http_client().get<api_envelope<project_webhooks_payload>>(
    `/api/v3/projects/${project_uuid}/webhooks`,
    { headers: auth_header(api_key) },
  )
  return r.data.data!

}
