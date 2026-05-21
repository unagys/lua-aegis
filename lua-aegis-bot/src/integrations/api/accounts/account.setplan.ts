import { http_client, internal_header, api_envelope } from '@integrations/api/_http'

// - POST /api/v4/admin/accounts/:discord_id/plan — admin (x-internal-key). - \\

export interface account_setplan_params {
  discord_id    : string
  plan          : string
  duration_days?: number
}

export interface account_setplan_result {
  discord_id      : string
  plan            : string
  expiry_date_unix: number
}

/**
 * @description set a customer's plan tier + expiry.
 * @param {account_setplan_params} params
 * @returns {Promise<account_setplan_result>}
 */
export async function api_account_setplan(params: account_setplan_params): Promise<account_setplan_result> {

  const { discord_id, plan, duration_days } = params
  const r = await http_client().post<api_envelope<account_setplan_result>>(
    `/api/v4/admin/accounts/${discord_id}/plan`,
    { plan, duration_days },
    { headers: internal_header() },
  )
  return r.data.data

}
