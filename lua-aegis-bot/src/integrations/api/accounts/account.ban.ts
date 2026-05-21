import { http_client, internal_header, api_envelope } from '@integrations/api/_http'

// - POST /api/v4/admin/accounts/:discord_id/ban — admin (x-internal-key). - \\

export interface account_ban_result {
  discord_id: string
  status    : string
  ban_reason: string | null
}

/**
 * @description suspend an account (blocks its api_key + dashboard login).
 * @param {{ discord_id: string, reason?: string }} params
 * @returns {Promise<account_ban_result>}
 */
export async function api_account_ban(params: { discord_id: string; reason?: string }): Promise<account_ban_result> {

  const { discord_id, reason } = params
  const r = await http_client().post<api_envelope<account_ban_result>>(
    `/api/v4/admin/accounts/${discord_id}/ban`,
    { reason },
    { headers: internal_header() },
  )
  return r.data.data

}
