// - PayPal REST client — OAuth token (cached) + thin fetch wrapper over the PayPal API.        - \\
// - credentials are read lazily from process.env so a dashboard-only deploy that never touches   - \\
// - billing doesn't refuse to boot; the first actual call throws clearly if unconfigured.        - \\

// - api base per environment. sandbox for testing, live for real money. flips on PAYPAL_ENV.     - \\
const __PAYPAL_LIVE_BASE    = 'https://api-m.paypal.com'
const __PAYPAL_SANDBOX_BASE = 'https://api-m.sandbox.paypal.com'

// - refresh the cached token this many seconds BEFORE its real expiry so an in-flight request     - \\
// - never races a mid-life expiry. PayPal tokens live ~9h; a 60s skew is plenty.                   - \\
const __TOKEN_SKEW_SECONDS = 60

interface __token_cache {
  access_token: string
  expires_at  : number   // - unix seconds when the cached token should be considered stale - \\
}

// - module-level single-flight cache. the token is app-wide (client_credentials grant), so one   - \\
// - cached value serves every request until it nears expiry.                                       - \\
let __cache: __token_cache | null = null

/**
 * @description resolve the PayPal API base url for the active environment. defaults to sandbox
 *   for any value other than an explicit 'live' so a missing/typo'd PAYPAL_ENV can never point
 *   real customers at the live money endpoint by accident.
 * @returns {string} the api-m base url
 */
export function paypal_api_base(): string {

  return (process.env.PAYPAL_ENV ?? 'sandbox').toLowerCase() === 'live'
    ? __PAYPAL_LIVE_BASE
    : __PAYPAL_SANDBOX_BASE

}

/**
 * @description read a required PayPal credential from env, throwing a clear error at call time
 *   when it's absent (lazy — never at module load).
 * @param {string} name - env var name
 * @returns {string}
 */
function __req_paypal_env(name: string): string {

  const val = process.env[name]
  if (!val) throw new Error(`[ - PAYPAL - ] missing required env var: ${name}`)
  return val

}

/**
 * @description fetch (and cache) a PayPal OAuth2 access token via the client_credentials grant.
 *   returns the cached token while it's still fresh; otherwise mints a new one.
 * @returns {Promise<string>} a bearer access token
 */
export async function paypal_access_token(): Promise<string> {

  const __now = Math.floor(Date.now() / 1000)
  if (__cache && __cache.expires_at > __now) return __cache.access_token

  const client_id = __req_paypal_env('PAYPAL_CLIENT_ID')
  const secret    = __req_paypal_env('PAYPAL_CLIENT_SECRET')
  const basic     = Buffer.from(`${client_id}:${secret}`).toString('base64')

  const res = await fetch(`${paypal_api_base()}/v1/oauth2/token`, {
    method : 'POST',
    headers: {
      'Authorization': `Basic ${basic}`,
      'Content-Type' : 'application/x-www-form-urlencoded',
    },
    body: 'grant_type=client_credentials',
  })

  if (!res.ok) {
    const body = await res.text().catch(() => '')
    throw new Error(`[ - PAYPAL - ] oauth token failed (${res.status}): ${body.slice(0, 200)}`)
  }

  const json = await res.json() as { access_token?: string; expires_in?: number }
  if (!json.access_token) throw new Error('[ - PAYPAL - ] oauth token response missing access_token')

  __cache = {
    access_token: json.access_token,
    expires_at  : __now + Math.max(0, (json.expires_in ?? 0) - __TOKEN_SKEW_SECONDS),
  }
  return __cache.access_token

}

/**
 * @description perform an authenticated JSON call against the PayPal API. handles token fetch,
 *   Bearer header, and JSON body serialisation. returns the parsed response plus the raw status
 *   so callers can branch on PayPal's semantic status codes (201 created, 200 captured, etc).
 * @param {string} path - api path beginning with '/', e.g. '/v2/checkout/orders'
 * @param {{ method?: string; body?: unknown; headers?: Record<string,string> }} [opts]
 * @returns {Promise<{ status: number; ok: boolean; json: any }>}
 */
export async function paypal_fetch(
  path : string,
  opts?: { method?: string; body?: unknown; headers?: Record<string, string> },
): Promise<{ status: number; ok: boolean; json: any }> {

  const token = await paypal_access_token()

  const res = await fetch(`${paypal_api_base()}${path}`, {
    method : opts?.method ?? 'GET',
    headers: {
      'Authorization': `Bearer ${token}`,
      'Content-Type' : 'application/json',
      ...(opts?.headers ?? {}),
    },
    body: opts?.body === undefined ? undefined : JSON.stringify(opts.body),
  })

  // - tolerate non-JSON bodies (gateway error pages) instead of throwing mid-flow. - \\
  const text = await res.text()
  let   json: any = {}
  try { json = text ? JSON.parse(text) : {} } catch { json = {} }
  return { status: res.status, ok: res.ok, json }

}
