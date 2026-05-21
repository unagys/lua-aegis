import { http_client, auth_header, api_envelope }       from '@integrations/api/_http'
import { project_webhooks_payload }                       from '@integrations/api/projects/project.webhooks_get'

// - PATCH /api/v3/projects/:project_uuid/webhooks — update one or more of the three webhook slots.   - \\
// -  empty string clears a slot; omitting a field leaves it unchanged.                                 - \\

/**
 * @description PATCH /api/v3/projects/:project_uuid/webhooks — update one or more webhook slots.
 *   pass empty string to clear a slot; omit a key to leave it unchanged.
 * @param {string} api_key
 * @param {string} project_uuid
 * @param {{ exec_logs_wh?: string; alert_logs_wh?: string; deploy_logs_wh?: string }} patch
 * @returns {Promise<project_webhooks_payload & { success: boolean }>}
 */
export async function project_webhooks_patch(

  api_key     : string,
  project_uuid: string,
  patch       : { exec_logs_wh?: string; alert_logs_wh?: string; deploy_logs_wh?: string },

): Promise<project_webhooks_payload & { success: boolean }> {

  const r = await http_client().patch<api_envelope<project_webhooks_payload & { success: boolean }>>(
    `/api/v3/projects/${project_uuid}/webhooks`,
    patch,
    { headers: auth_header(api_key) },
  )
  return r.data.data!

}
