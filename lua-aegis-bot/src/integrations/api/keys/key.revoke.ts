import { http_client, mint_bot_jwt, bearer_header } from '@integrations/api/_http'

// - POST /api/v3/keys/revoke — authed (bot JWT). - \\

export interface key_revoke_params {
  key    : string
  reason?: string
}

/**
 * @description revoke a license key.
 * @param {key_revoke_params} params
 * @returns {Promise<void>}
 */
export async function api_key_revoke(params: key_revoke_params): Promise<void> {

  const jwt = await mint_bot_jwt()
  await http_client().post('/api/v3/keys/revoke', params, { headers: bearer_header(jwt) })

}
