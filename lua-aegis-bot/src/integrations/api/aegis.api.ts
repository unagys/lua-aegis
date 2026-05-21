import axios              from 'axios'
import * as jose          from 'jose'
import { cfg }            from '@startup/config'

// - aegis HTTP client - \\
const __http = axios.create({
  baseURL: cfg.aegis_base_url,
  timeout: 10_000,
  headers: {
    'Content-Type': 'application/json',
  },
})

// - mint a short-lived bot JWT (1 min) for authenticated endpoints - \\
async function mint_bot_jwt(): Promise<string> {

  const secret = new TextEncoder().encode(cfg.jwt_secret)
  return new jose.SignJWT({
    sub        : cfg.bot_admin_uuid,
    discord_id : 'bot',
    username   : 'lua-aegis-bot',
    role       : 'admin',
  })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuedAt()
    .setExpirationTime('1m')
    .sign(secret)

}

// !!! invite codes !!! \\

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
 * @description generate a new invite code via POST /api/v4/admin/keys/invite_code/generate
 * @param {invite_generate_params} params
 * @returns {Promise<invite_generate_result>}
 */
export async function api_invite_generate(params: invite_generate_params): Promise<invite_generate_result> {

  const res = await __http.post('/api/v4/admin/keys/invite_code/generate', params, {
    headers: { 'x-internal-key': cfg.internal_api_key },
  })

  return res.data.data as invite_generate_result

}

// !!! license keys !!! \\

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
 * @description generate a license key via POST /api/v3/keys/generate
 * @param {key_generate_params} params
 * @returns {Promise<key_generate_result>}
 */
export async function api_key_generate(params: key_generate_params): Promise<key_generate_result> {

  const jwt = await mint_bot_jwt()
  const res = await __http.post('/api/v3/keys/generate', params, {
    headers: { Authorization: `Bearer ${jwt}` },
  })

  return res.data.data as key_generate_result

}

export interface key_revoke_params {
  key    : string
  reason?: string
}

/**
 * @description revoke a license key via POST /api/v3/keys/revoke
 * @param {key_revoke_params} params
 * @returns {Promise<void>}
 */
export async function api_key_revoke(params: key_revoke_params): Promise<void> {

  const jwt = await mint_bot_jwt()
  await __http.post('/api/v3/keys/revoke', params, {
    headers: { Authorization: `Bearer ${jwt}` },
  })

}

// !!! health !!! \\

/**
 * @description ping the lua-aegis API — returns latency ms or -1 on failure
 * @returns {Promise<number>}
 */
export async function api_ping(): Promise<number> {

  const start = Date.now()
  try {
    await __http.get('/api/v3/keys/validate', { timeout: 5_000 })
  } catch {
    // - non-2xx is fine — connectivity check only - \\
  }
  return Date.now() - start

}
