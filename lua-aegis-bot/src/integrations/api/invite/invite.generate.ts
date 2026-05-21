import { http_client, internal_header, api_envelope } from '@integrations/api/_http'

// - POST /api/v4/admin/keys/invite_code/generate — admin (x-internal-key). - \\

export interface invite_generate_params {
  plan_type    : string
  created_by  ?: string
  duration_days?: number
}

export interface invite_generate_result {
  invite_code  : string
  plan_type    : number | null
  duration_days: number
  created_at   : string
}

/**
 * @description generate a new invite code.
 * @param {invite_generate_params} params
 * @returns {Promise<invite_generate_result>}
 */
export async function api_invite_generate(params: invite_generate_params): Promise<invite_generate_result> {

  const r = await http_client().post<api_envelope<invite_generate_result>>(
    '/api/v4/admin/keys/invite_code/generate',
    params,
    { headers: internal_header() },
  )
  return r.data.data

}
