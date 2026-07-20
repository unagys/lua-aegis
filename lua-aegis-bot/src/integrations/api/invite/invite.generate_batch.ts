import { http_client, internal_header, api_envelope } from '@integrations/api/_http'

// - POST /api/v4/admin/keys/invite_code/batch — admin (x-internal-key). bulk reseller codes. - \\

export interface invite_generate_batch_params {
  plan_type    : string
  count        : number
  created_by  ?: string
  duration_days?: number
}

export interface invite_generate_batch_result {
  invite_codes : string[]
  plan_type    : number | null
  duration_days: number
  count        : number
  created_at   : string
}

/**
 * @description bulk-generate invite codes for reseller distribution.
 * @param {invite_generate_batch_params} params
 * @returns {Promise<invite_generate_batch_result>}
 */
export async function api_invite_generate_batch(params: invite_generate_batch_params): Promise<invite_generate_batch_result> {

  const r = await http_client().post<api_envelope<invite_generate_batch_result>>(
    '/api/v4/admin/keys/invite_code/batch',
    params,
    { headers: internal_header() },
  )
  return r.data.data

}
