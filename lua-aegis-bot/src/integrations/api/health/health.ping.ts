import { http_client } from '@integrations/api/_http'

// - GET /api/v3/keys/validate — connectivity check only. - \\

/**
 * @description ping the lua-aegis API — returns round-trip latency in ms (non-2xx is fine).
 * @returns {Promise<number>}
 */
export async function api_ping(): Promise<number> {

  const start = Date.now()
  try {
    await http_client().get('/api/v3/keys/validate', { timeout: 5_000 })
  } catch {
    // - non-2xx is fine — connectivity check only - \\
  }
  return Date.now() - start

}
