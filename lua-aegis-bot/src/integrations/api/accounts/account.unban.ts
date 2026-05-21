import { http_client, internal_header, api_envelope } from '@integrations/api/_http'

// - POST /api/v4/admin/accounts/:discord_id/unban — admin (x-internal-key). - \\

export interface account_unban_result {
  discord_id: string
  status    : string
}

/**
 * @description lift a suspension (status → active).
 * @param {string} discord_id
 * @returns {Promise<account_unban_result>}
 */
export async function api_account_unban(discord_id: string): Promise<account_unban_result> {

  const r = await http_client().post<api_envelope<account_unban_result>>(
    `/api/v4/admin/accounts/${discord_id}/unban`,
    {},
    { headers: internal_header() },
  )
  return r.data.data

}
