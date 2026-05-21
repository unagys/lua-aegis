import { http_client, internal_header, api_envelope } from '@integrations/api/_http'

// - GET /api/v4/admin/accounts?plan=&limit=&offset= — admin (x-internal-key). - \\

export interface admin_account_row {
  id              : string
  discord_id      : string
  username        : string
  plan            : string
  status          : string
  expiry_date_unix: number
  reg_date_unix   : number
}

export interface accounts_list_params {
  plan  ?: string
  limit ?: number
  offset?: number
}

export interface accounts_list_result {
  accounts: admin_account_row[]
  has_more: boolean
  limit   : number
  offset  : number
}

/**
 * @description paginated account list.
 * @param {accounts_list_params} params
 * @returns {Promise<accounts_list_result>}
 */
export async function api_accounts_list(params: accounts_list_params = {}): Promise<accounts_list_result> {

  const r = await http_client().get<api_envelope<accounts_list_result>>(
    '/api/v4/admin/accounts',
    {
      headers: internal_header(),
      params : { plan: params.plan, limit: params.limit, offset: params.offset },
    },
  )
  return r.data.data

}
