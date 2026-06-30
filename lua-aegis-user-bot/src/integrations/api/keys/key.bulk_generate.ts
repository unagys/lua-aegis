import { http_client, auth_header, api_envelope } from '@integrations/api/_http'

// - POST /api/v3/projects/:project_uuid/users/keys/mass_generate — bulk-generate unused keys for one  - \\
// -  project. this is the SAME endpoint the dashboard's "mass generate" uses; it accepts the bot's     - \\
// -  Bearer api_key via the server's dual-auth gate. /bulk_key consumes this and DMs the keys.         - \\

export interface bulk_generate_params {
  amount      : number
  expire_days?: number
  key_note   ?: string
}

export interface bulk_generate_result {
  generated : number
  key_expire: number | null
  keys      : string[]
}

interface __mass_generate_payload {
  generated: number
  keys     : Array<{ key: string; key_expire: number | null; created_at: string }>
}

/**
 * @description generate `amount` unused keys for a project via the mass-generate endpoint.
 * @param {string} api_key
 * @param {string} project_uuid
 * @param {bulk_generate_params} params
 * @returns {Promise<bulk_generate_result>}
 */
export async function bulk_generate_keys(

  api_key     : string,
  project_uuid: string,
  params      : bulk_generate_params,

): Promise<bulk_generate_result> {

  const r = await http_client().post<api_envelope<__mass_generate_payload>>(
    `/api/v3/projects/${project_uuid}/users/keys/mass_generate`,
    { amount: params.amount, days: params.expire_days, note: params.key_note },
    { headers: auth_header(api_key) },
  )
  const __data = r.data.data!

  return {
    generated : __data.generated,
    key_expire: __data.keys[0]?.key_expire ?? null,
    keys      : __data.keys.map(k => k.key),
  }

}
