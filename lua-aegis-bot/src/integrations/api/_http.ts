import axios, { AxiosInstance } from 'axios'
import * as jose                from 'jose'
import { cfg }                  from '@startup/config'

// - shared http infra for the lua-aegis admin api client. one axios singleton per process; every     - \\
// -  per-endpoint file under this folder imports from here so a single base URL / timeout / auth      - \\
// -  change applies to every call. two auth modes: x-internal-key (platform-admin endpoints) and a    - \\
// -  short-lived bot JWT (authed v3 endpoints). api_envelope<T> is the dashboard response shape —      - \\
// -  per-endpoint files unwrap r.data.data when returning to callers.                                  - \\

const __timeout = 10_000

let __client: AxiosInstance | null = null

/**
 * @description axios singleton — base URL from config, JSON headers, 10s timeout.
 * @returns {AxiosInstance}
 */
export function http_client(): AxiosInstance {

  if (!__client) {
    __client = axios.create({
      baseURL: cfg.aegis_base_url,
      timeout: __timeout,
      headers: { 'Content-Type': 'application/json' },
    })
  }
  return __client

}

// - generic dashboard envelope. per-endpoint files unwrap `r.data.data`. - \\
export interface api_envelope<T> {
  success   : boolean
  data      : T
  requestid?: string
}

/**
 * @description mint a short-lived (1 min) admin bot JWT for authenticated v3 endpoints.
 * @returns {Promise<string>}
 */
export async function mint_bot_jwt(): Promise<string> {

  const secret = new TextEncoder().encode(cfg.jwt_secret)
  return new jose.SignJWT({
    sub       : cfg.bot_admin_uuid,
    discord_id: 'bot',
    username  : 'lua-aegis-bot',
    role      : 'admin',
  })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuedAt()
    .setExpirationTime('1m')
    .sign(secret)

}

/**
 * @description header object for platform-admin endpoints (x-internal-key).
 * @returns {Record<string, string>}
 */
export function internal_header(): Record<string, string> {

  return { 'x-internal-key': cfg.internal_api_key }

}

/**
 * @description Bearer header for a minted bot JWT.
 * @param {string} jwt
 * @returns {Record<string, string>}
 */
export function bearer_header(jwt: string): Record<string, string> {

  return { Authorization: `Bearer ${jwt}` }

}
