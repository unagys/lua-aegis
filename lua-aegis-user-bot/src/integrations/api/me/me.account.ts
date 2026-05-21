import { http_client, auth_header, api_envelope } from '@integrations/api/_http'

// - GET /api/v3/me/account — validates the api_key and returns the owning account snapshot. used by - \\
// -  /login to confirm the key works before persisting the guild→account binding.                    - \\

export interface me_account_payload {
  account: {
    id              : string
    discord_id      : string
    username        : string
    plan            : string
    server_region   : string
    reg_date_unix   : number
    api_key_expire ?: number | null
  }
}

/**
 * @description GET /api/v3/me/account — validates the api_key + returns the owning account.
 * @param {string} api_key
 * @returns {Promise<me_account_payload>}
 */
export async function me_account(api_key: string): Promise<me_account_payload> {

  const r = await http_client().get<api_envelope<me_account_payload>>(
    '/api/v3/me/account',
    { headers: auth_header(api_key) },
  )
  return r.data.data!

}
