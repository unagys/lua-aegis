import { http_client, internal_header, api_envelope } from '@integrations/api/_http'

// - GET /api/v4/admin/accounts/:discord_id — admin (x-internal-key). - \\

export interface admin_account {
  discord_id      : string
  username        : string
  plan            : string
  status          : string
  ban_reason      : string | null
  banned_at       : number | null
  expiry_date_unix: number
  reg_date_unix   : number
  server_region   : string
}

/**
 * @description fetch one customer account by Discord id.
 * @param {string} discord_id
 * @returns {Promise<admin_account>}
 */
export async function api_account_get(discord_id: string): Promise<admin_account> {

  const r = await http_client().get<api_envelope<admin_account>>(
    `/api/v4/admin/accounts/${discord_id}`,
    { headers: internal_header() },
  )
  return r.data.data

}
