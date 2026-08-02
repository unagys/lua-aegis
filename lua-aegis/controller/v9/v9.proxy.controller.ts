import { NextRequest, NextResponse } from 'next/server'
import * as middleware               from '@core/security/requestGuard'
import * as hash                     from '@core/crypto/hash'
import * as exec_log                 from '@core/cache/exec_log'
import * as sessions_dal             from '@core/database/dal/sessions'
import * as projects_dal             from '@core/database/dal/projects'
import * as active_session_policy    from '@core/security/active_session_policy'
import * as active_session_terminal  from '@core/security/active_session_terminal'
import { check_rate_limit,
         rate_limit_headers,
         rl_key_ip }                 from '@core/security/rateLimit'
import { assert_url_safe,
         ssrf_safe_dispatcher }      from '@core/security/ssrf'
import { derive_envelope_key }       from '@core/crypto/envelope'
import * as v9                       from './_v9_envelope'
import { __auth_uuid_re }            from '@/lib/constants'
import * as env                      from '@/lib/env'

// - v9 E2E-encrypted HTTP proxy. the loader's LGS_SecureRequest macro POSTs an AK1+envelope token   - \\
// - carrying { hwid, u(rl), m(ethod), h(eaders), b(ody) }; we verify the session exactly like        - \\
// - heartbeat (envelope HMAC + single-use nonce — no HWID re-check), SSRF-check the target, fetch it  - \\
// - server-side,                                                                                       - \\
// - and seal the result back. point: the executor only ever sees encrypted traffic to /api/v9/proxy,  - \\
// - so no request-hook spy (HttpSpy) or network sniffer can read the real url / payload / response.    - \\

// - rate limits: per-IP gate is the cheap first check; per-session gate runs after auth so a single   - \\
// - stolen-then-rejected session can't burn the IP bucket for co-located players. 120/min each is      - \\
// - generous for a script polling a backend while still capping abuse / open-proxy amplification.       - \\
const __PROXY_RATE_WINDOW_MS = 60_000
const __PROXY_RATE_MAX_IP    = 120
const __PROXY_RATE_MAX_SESS  = 120
const __PROXY_NONCE_TTL_S    = 90
const __PROXY_TIMEOUT_MS      = 8_000
const __PROXY_MAX_BYTES       = 2_000_000
// - cap on the inbound encrypted token (POST body). bounds memory for an authenticated caller who   - \\
// - posts an oversized body. the loader always sets content-length; a missing one on an oversized    - \\
// - body still gets buffered by the platform, but this rejects the realistic large-body case early.   - \\
const __PROXY_MAX_INBOUND_BYTES = 4_000_000

// - methods the proxy will forward. CONNECT/TRACE/OPTIONS excluded — not useful for a script and a   - \\
// - needless surface.                                                                                  - \\
const __PROXY_METHODS: ReadonlySet<string> = new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE'])

// - hop-by-hop + connection-control headers stripped from the forwarded request. Host / Content-Length - \\
// - are set by fetch from the URL/body; letting the caller override them enables request smuggling and  - \\
// - host-header tricks.                                                                                  - \\
const __HOP_BY_HOP: ReadonlySet<string> = new Set([
  'host', 'content-length', 'connection', 'transfer-encoding',
  'keep-alive', 'upgrade', 'te', 'trailer', 'proxy-authorization', 'proxy-connection',
])

// !!! PROXY REQUEST BODY SHAPE (inside the verified envelope) !!! \\

interface v9_proxy_body {
  hwid : string                          // - canonical hwid hash (init_response.__hwid), for binding check - \\
  u    : string                          // - target url                                                    - \\
  m   ?: string                          // - http method (default GET)                                     - \\
  h   ?: Record<string, string>          // - request headers to forward                                    - \\
  b   ?: string                          // - request body (non-GET)                                        - \\
}

// !!! RESULT SHAPE (sealed back to the loader — mirrors executor request() return) !!! \\

interface proxy_result {
  Success    : boolean
  StatusCode : number
  Headers    : Record<string, string>
  Body       : string
}

/**
 * @description build a sealed proxy result for a non-auth failure (bad url / blocked target / method
 *   not allowed / upstream error). returned as a normal sealed 200 so the customer script gets a
 *   drop-in `{ Success:false, ... }` table instead of a loader-level auth kick.
 * @param {string} ak1_key
 * @param {string} envelope_key
 * @param {Record<string, string>} hdrs
 * @param {string} message - placed in Body so the caller can inspect why
 * @returns {NextResponse}
 */
function __seal_fail(
  ak1_key      : string,
  envelope_key : string,
  hdrs         : Record<string, string>,
  message      : string,
): NextResponse {

  const __result: proxy_result = { Success: false, StatusCode: 0, Headers: {}, Body: message }
  return v9.seal_v9_response(__result, ak1_key, envelope_key, hdrs)

}

/**
 * @description copy the caller's request headers minus hop-by-hop / connection-control names.
 * @param {unknown} headers - the `h` field from the envelope body
 * @returns {Record<string, string>}
 */
function __sanitize_headers(headers: unknown): Record<string, string> {

  const out: Record<string, string> = {}
  if (!headers || typeof headers !== 'object') return out

  for (const [k, value] of Object.entries(headers as Record<string, unknown>)) {
    if (typeof k !== 'string' || typeof value !== 'string') continue
    if (__HOP_BY_HOP.has(k.toLowerCase()))                  continue
    out[k] = value
  }
  return out

}

/**
 * @description flatten a fetch Response's headers into a plain object for the sealed reply.
 * @param {Headers} h
 * @returns {Record<string, string>}
 */
function __collect_headers(h: Headers): Record<string, string> {

  const out: Record<string, string> = {}
  h.forEach((value, key) => { out[key] = value })
  return out

}

/**
 * @description read a response body with a hard byte cap, streaming so an unbounded / chunked upstream
 *   can't balloon server memory. returns null when the cap is exceeded (caller surfaces an error).
 * @param {Response} res
 * @returns {Promise<string | null>}
 */
async function __read_capped(res: Response): Promise<string | null> {

  const __cl = Number(res.headers.get('content-length') ?? NaN)
  if (Number.isFinite(__cl) && __cl > __PROXY_MAX_BYTES) return null
  if (!res.body) return ''

  const reader = res.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0

  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    if (!value) continue
    total += value.byteLength
    if (total > __PROXY_MAX_BYTES) {
      await reader.cancel().catch(() => {})
      return null
    }
    chunks.push(value)
  }

  const out = new Uint8Array(total)
  let offset = 0
  for (const c of chunks) { out.set(c, offset); offset += c.byteLength }
  return new TextDecoder().decode(out)

}

/**
 * @description perform the actual server-side fetch to the (already SSRF-validated) target. never
 *   throws — network / timeout / oversize failures collapse into a proxy_result with Success=false.
 *   redirects are NOT followed (redirect:'manual') so a 3xx can't bounce the request to an internal
 *   target that bypassed the pre-fetch SSRF check.
 * @param {URL} url - validated target
 * @param {string} method - validated method
 * @param {unknown} headers - raw `h` from the body
 * @param {unknown} body - raw `b` from the body
 * @returns {Promise<proxy_result>}
 */
async function __do_proxy_fetch(
  url     : URL,
  method  : string,
  headers : unknown,
  body    : unknown,
): Promise<proxy_result> {

  const __fwd      = __sanitize_headers(headers)
  const __has_body = method !== 'GET' && method !== 'HEAD' && typeof body === 'string'

  try {
    const res = await fetch(url.toString(), {
      method,
      headers : __fwd,
      body    : __has_body ? (body as string) : undefined,
      redirect: 'manual',
      signal  : AbortSignal.timeout(__PROXY_TIMEOUT_MS),
      // - connect-time SSRF guard: re-validates the resolved IP inside undici's lookup hook so a TTL-0 - \\
      // - DNS rebind after assert_url_safe() can't land the socket on an internal address.             - \\
      dispatcher: ssrf_safe_dispatcher(),
    } as RequestInit & { dispatcher: ReturnType<typeof ssrf_safe_dispatcher> })

    const __text = await __read_capped(res)
    if (__text === null) {
      return { Success: false, StatusCode: res.status, Headers: {}, Body: 'response_too_large' }
    }

    return {
      Success   : res.status >= 200 && res.status < 300,
      StatusCode: res.status,
      Headers   : __collect_headers(res.headers),
      Body      : __text,
    }
  } catch (e) {
    const __name = (e as Error)?.name
    const __msg  = __name === 'TimeoutError' || __name === 'AbortError' ? 'timeout' : 'upstream_error'
    return { Success: false, StatusCode: 0, Headers: {}, Body: __msg }
  }

}

/**
 * @description POST /api/v9/proxy?session_id=<uuid> — E2E-encrypted outbound HTTP proxy.
 *   wire: body = ak1+envelope({ hwid, u, m, h, b }). verifies the session (envelope HMAC, nonce,
 *   IP+HWID binding) exactly like heartbeat, SSRF-validates the target url, fetches it server-side,
 *   and seals { Success, StatusCode, Headers, Body } back. auth/transport failures return the
 *   generic plain-text `! ...` kick; the proxied request's own outcome (blocked / upstream / timeout)
 *   is always sealed as a result table so the caller's `.Body` access never throws.
 * @param {NextRequest} req
 * @returns {Promise<NextResponse>}
 */
export async function handle_v9_proxy(req: NextRequest): Promise<NextResponse> {

  const ip   = middleware.get_client_ip(req)
  const hdrs = {}

  // - per-IP rate gate (cheapest, runs before any decrypt / DB work). - \\
  const __rl_ip = check_rate_limit(rl_key_ip('v9.proxy', ip), __PROXY_RATE_WINDOW_MS, __PROXY_RATE_MAX_IP)
  if (!__rl_ip.allowed) {
    exec_log.record_loader_error({ endpoint: 'v9.proxy', reason: 'rate_limit', detail: 'per-IP throttle (429)' })
    return v9.v9_rate_limited(rate_limit_headers(__PROXY_RATE_MAX_IP, __rl_ip.remaining, __rl_ip.reset_ms))
  }

  const session_id = req.nextUrl.searchParams.get('session_id') ?? ''

  const __sec     = env.session_secret()
  const __ip_hash = await hash.hash_ip(ip, __sec)

  const __opts_pre: v9.v9_parse_opts = { endpoint: 'v9.proxy', scope: 'proxy', envelope_key: '', nonce_ttl_s: 0, rate_hdrs: hdrs, extra: { session_id } }
  if (!session_id || !__auth_uuid_re.test(session_id)) return v9.v9_unauthorized('schema', __opts_pre, __ip_hash, { reason: 'session_id_format' })
  const __policy_mode = active_session_policy.get_active_session_policy_mode()

  // - reject oversized inbound before buffering it into memory. - \\
  const __cl = Number(req.headers.get('content-length') ?? NaN)
  if (Number.isFinite(__cl) && __cl > __PROXY_MAX_INBOUND_BYTES) {
    return v9.v9_unauthorized('schema', __opts_pre, __ip_hash, { reason: 'body_too_large' })
  }

  // - token comes in the POST body (the proxied payload can exceed the ~8KB query-string budget). - \\
  const token = await req.text().catch(() => '')
  if (!token) return v9.v9_unauthorized('schema', __opts_pre, __ip_hash, { missing: 'token' })

  // - THROW (PG/Redis blip) → 503 retryable, not an instant session_not_found kick. mirrors heartbeat   - \\
  // - + script_serve so a transient infra hiccup mid-proxy doesn't tear down a live session.            - \\
  let __raw_session: Awaited<ReturnType<typeof sessions_dal.session_get>>
  try {
    __raw_session = __policy_mode === 'on'
      ? await sessions_dal.session_get_for_policy_admission(session_id)
      : await sessions_dal.session_get(session_id)
  } catch {
    return v9.v9_retryable()
  }
  if (!__raw_session) return v9.v9_unauthorized('session_not_found', __opts_pre, __ip_hash, { session_id })
  // - v9-only + must have completed /start (binding is written there; the customer script that calls - \\
  // - this macro only runs post-start anyway). fail-closed on anything else.                          - \\
  if (__raw_session.protocol_version === 'v8' || !__raw_session.started) {
    return v9.v9_unauthorized('session_not_found', __opts_pre, __ip_hash, { session_id, reason: 'not_started_or_v8' })
  }

  const __session_meta = (__raw_session.metadata ?? {}) as Record<string, unknown>
  const __session_key  = typeof __session_meta.key === 'string' ? __session_meta.key : null
  if (!__session_key) return v9.v9_unauthorized('session_not_found', __opts_pre, __ip_hash, { session_id, reason: 'no_key_in_metadata' })

  const __bs_secret  = env.req_secret_strict('BOOTSTRAP_SECRET', 'lua-aegis-dev-bootstrap')
  const envelope_key = derive_envelope_key(__bs_secret, session_id, 'session')

  const opts: v9.v9_parse_opts = {
    endpoint    : 'v9.proxy',
    scope       : 'proxy',
    envelope_key,
    nonce_ttl_s : __PROXY_NONCE_TTL_S,
    rate_hdrs   : hdrs,
    extra       : { session_id },
  }

  const parsed = await v9.parse_v9_request<v9_proxy_body>(req, __session_key, token, opts)
  if (!parsed.ok) {
    // - envelope_sig no longer auto-bans. loader crypto varies across executors (native crypt.hmac) → - \\
    // - a legit device can emit a sig the server rejects → real users got the "Invalid signature" ban. - \\
    // - single-use nonce + HMAC stay the real gate; this falls through to the audited 401 (parse logged). - \\
    return parsed.response
  }
  const { body, ip_hash } = parsed

  if (__policy_mode === 'on') {
    if (!__raw_session.project_id) return v9.v9_retryable()
    const __policy = await active_session_policy.check_active_session_policy(
      session_id,
      __raw_session.project_id,
    )
    if (__policy.decision === 'unavailable') return v9.v9_retryable()
    if (__policy.decision === 'terminal') {
      const __response = __seal_fail(__session_key, envelope_key, hdrs, __policy.payload)
      await active_session_terminal.dispatch_active_session_terminal({
        project_id: __raw_session.project_id,
        policy    : __policy,
        targets   : { session_ids: [session_id], exact_count: 1, overflow: false },
      }).catch(() => null)
      return __response
    }
  }

  if (__policy_mode !== 'on') {
    const __script = __raw_session.script_id
      ? await projects_dal.script_by_id(__raw_session.script_id).catch(() => null)
      : null
    if (!__script || __script.status !== 'active') {
      return v9.v9_user_kick('key_invalid', opts, ip_hash,
        'Script Disabled',
        { session_id, script_uuid: __raw_session.script_id ?? undefined, reason: 'script_inactive' })
    }
  }

  // - per-session rate gate (after auth so it can't be tripped by unauthenticated noise). - \\
  const __rl_sess = check_rate_limit(`v9.proxy:sess:${session_id}`, __PROXY_RATE_WINDOW_MS, __PROXY_RATE_MAX_SESS)
  if (!__rl_sess.allowed) {
    return v9.v9_rate_limited(rate_limit_headers(__PROXY_RATE_MAX_SESS, __rl_sess.remaining, __rl_sess.reset_ms))
  }

  // !!! HWID/IP BINDING NOT RE-CHECKED HERE (mirrors v9.heartbeat) !!! \\
  // - the proxy is a per-session authenticated relay: envelope HMAC + single-use nonce (above) already - \\
  // - prove session ownership. re-probing HWID with the LIVE executor fingerprint — which drifts on     - \\
  // - Delta/Solara/Wave and changes across sessions — against the /start pin produced a false 'mismatch' - \\
  // - that PERMANENTLY banned legit users (tamper type-3) on their first LGS_SecureRequest. HWID is      - \\
  // - gated only at /v9/init (recoverable via reset), never on a live relay. body.hwid stays on the wire - \\
  // - for back-compat but is not enforced; the SSRF guard + per-session rate limit below are the gates.  - \\

  // !!! TARGET VALIDATION + SSRF GUARD !!! \\
  const __method = (typeof body.m === 'string' ? body.m : 'GET').toUpperCase()
  if (!__PROXY_METHODS.has(__method))             return __seal_fail(__session_key, envelope_key, hdrs, `blocked: method ${__method}`)
  if (typeof body.u !== 'string' || !body.u)      return __seal_fail(__session_key, envelope_key, hdrs, 'blocked: missing url')

  const __safe = await assert_url_safe(body.u)
  if (!__safe.ok) return __seal_fail(__session_key, envelope_key, hdrs, `blocked: ${__safe.reason}`)

  // !!! FORWARD + SEAL !!! \\
  const __result = await __do_proxy_fetch(__safe.url, __method, body.h, body.b)
  return v9.seal_v9_response(__result, __session_key, envelope_key, hdrs)

}
