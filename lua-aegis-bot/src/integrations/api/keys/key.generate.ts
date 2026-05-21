import { http_client, mint_bot_jwt, bearer_header, api_envelope } from '@integrations/api/_http'

// - POST /api/v3/keys/generate — authed (bot JWT). - \\

export interface key_generate_params {
  label        : string
  script_id    : string
  expires_days?: number
  hwid_limit?  : number
}

export interface key_generate_result {
  key       : string
  label     : string
  expires_at: string | null
  hwid_limit: number
}

/**
 * @description generate a license key.
 * @param {key_generate_params} params
 * @returns {Promise<key_generate_result>}
 */
export async function api_key_generate(params: key_generate_params): Promise<key_generate_result> {

  const jwt = await mint_bot_jwt()
  const r   = await http_client().post<api_envelope<key_generate_result>>(
    '/api/v3/keys/generate',
    params,
    { headers: bearer_header(jwt) },
  )
  return r.data.data

}
