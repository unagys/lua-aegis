import { NextRequest, NextResponse }  from 'next/server'
import { z }                          from 'zod'
import * as rate_limit               from '@core/security/rateLimit'
import * as middleware               from '@core/security/requestGuard'
import * as hash                     from '@core/crypto/hash'
import * as audit                    from '@core/logger/audit'
import * as session_store            from '@core/security/session_store'
import * as sessions_dal             from '@core/database/dal/sessions'
import * as outbound                 from '@core/database/dal/outbound_messages'
import * as ws_registry              from '@core/realtime/ws_registry'
import * as models                   from '@/models'
import type { heartbeat_response }   from '@/models'
import { __rl_heartbeat,
         __hb_extend_s,
         __auth_ts_tolerance_s }     from '@/lib/constants'
import * as env                      from '@/lib/env'

const __schema = z.object({
  session_id: z.string().uuid(),
  ts        : z.number().int().positive(),
  hwid      : z.string().min(4).max(256),
})

/**
 * @description handle a heartbeat for the given (session_id, ts) — used by both POST and GET entry
 *   points so the wire format choice doesn't change the actual logic.
 * @param {NextRequest} req
 * @param {{session_id:string, ts:number, hwid:string}} payload
 * @returns {Promise<NextResponse>}
 */
async function __handle(

  req    : NextRequest,
  payload: { session_id: string; ts: number; hwid: string },

): Promise<NextResponse> {

  // - v8 kill-switch: covers both POST and GET heartbeat entry points. - \\
  if (process.env.LUA_AEGIS_V8_DISABLED === '1') {
    return new NextResponse('OUTDATED_LOADER', { status: 410, headers: { 'Content-Type': 'text/plain' } })
  }

  const ip   = middleware.get_client_ip(req)
  const rl   = rate_limit.check_rate_limit(`heartbeat:${ip}`, __rl_heartbeat.window_ms, __rl_heartbeat.max)
  const hdrs = rate_limit.rate_limit_headers(__rl_heartbeat.max, rl.remaining, rl.reset_ms)

  if (!rl.allowed) {
    return NextResponse.json(models.err_response('Rate limit exceeded', 'RATE_LIMIT'), { status: 429, headers: hdrs })
  }

  const { session_id, ts } = payload

  // - reject stale timestamps (±60s tolerance) - \\
  const now = Math.floor(Date.now() / 1000)
  if (Math.abs(now - ts) > __auth_ts_tolerance_s) {
    return NextResponse.json(models.err_response('Timestamp out of range', 'STALE_REQUEST'), { status: 400, headers: hdrs })
  }

  // - scheduled shutdown gate: dashboard /actions can stamp metadata.kick_at on the session row.   - \\
  // - if that timestamp has elapsed we enqueue the final toast (kick_title/desc) for this drain    - \\
  // - and then force-expire so the upcoming session_refresh returns null → 401 → loader kicks.     - \\
  const __raw_session = await sessions_dal.session_get(session_id).catch(() => null)

  // - cross-protocol guard: /v8/heartbeat has NO envelope, NO nonce, NO HMAC, NO binding check.    - \\
  // - that's tolerable for v8-issued sessions (the legacy protocol intentionally trades some        - \\
  // - liveness for simplicity), but for v9 sessions it would let any party who learned the          - \\
  // - session_id (e.g. stolen from /v9/init plaintext) refresh-TTL, drain outbound toasts, and      - \\
  // - even trip kick_at to force-expire the legit session. v9-issued sessions MUST heartbeat via    - \\
  // - /v9/heartbeat which validates the envelope. 401 with no detail leaks nothing.                  - \\
  if (__raw_session && __raw_session.protocol_version === 'v9') {
    audit.audit_log({
      event   : 'auth.whitelist_init',
      ip_hash : await hash.hash_ip(ip, env.session_secret()),
      metadata: { result: 'cross_protocol_heartbeat_refused', session_id, protocol: 'v9' },
    })
    return NextResponse.json(models.err_response('Session expired', 'SESSION_EXPIRED'), { status: 401, headers: hdrs })
  }

  const __kick_meta   = (__raw_session?.metadata ?? null) as Record<string, unknown> | null
  const __kick_at     = typeof __kick_meta?.kick_at === 'number' ? __kick_meta.kick_at : null
  // - already-expired guard: force_expire (below) doesn't clear metadata.kick_at, so without this   - \\
  // - check every subsequent heartbeat would re-enter this branch and spam outbound rows.            - \\
  const __already_expired = !!__raw_session && __raw_session.expires_at <= now

  if (__raw_session && __kick_at != null && __kick_at <= now && !__already_expired) {

    // - envelope precedence:                                                                          - \\
    // -   kick_key present → key-only delivery; loader resolves title+desc from kick_message[k].      - \\
    // -                       kick_title/kick_desc are intentionally ignored to avoid leaking         - \\
    // -                       leftover values from a prior /actions call (e.g. shutdown→restart on    - \\
    // -                       the same session) which would override the key's centralized wording.   - \\
    // -   else              → inline {t,d} (legacy shutdown flow), with hardcoded defaults as fallback. - \\
    const __kick_key = typeof __kick_meta?.kick_key === 'string' ? __kick_meta.kick_key : null

    let __payload: string
    if (__kick_key) {
      __payload = JSON.stringify({ k: __kick_key })
    } else {
      const __kick_title = typeof __kick_meta?.kick_title === 'string' ? __kick_meta.kick_title : 'Session Expired'
      const __kick_desc  = typeof __kick_meta?.kick_desc  === 'string' ? __kick_meta.kick_desc  : 'You have been shutdowned by the owner -- as a request'
      __payload = JSON.stringify({ t: __kick_title, d: __kick_desc })
    }

    // - enqueue the final toast so the loader sees the reason in this drain (best-effort) - \\
    try {
      await outbound.outbound_enqueue({
        session_id,
        project_id: __raw_session.project_id ?? null,
        user_id   : __raw_session.user_id    ?? null,
        // - structured payload (matches /actions): loader json-decodes for Title + Text - \\
        payload   : __payload,
      })
    } catch { /* non-fatal */ }

    // - realtime push: deliver the kick to any live WebSocket and close it. fallback path  - \\
    // - below still 401s the heartbeat for executors without an active WS connection.       - \\
    void ws_registry.notify_shutdown(session_id, __payload).catch(() => {})

    // - force expire so session_refresh below returns null and we 401 the heartbeat - \\
    try {
      if (__raw_session.project_id) {
        await sessions_dal.session_force_expire(session_id, __raw_session.project_id)
      }
    } catch { /* non-fatal — the TTL refresh path will still gate this out next tick */ }

  }

  // - refresh session TTL — session_refresh already checks started=true + TTL - \\
  const refreshed = __raw_session
    ? await session_store.session_refresh(session_id, __hb_extend_s, __raw_session.started)
    : null

  const ip_hash = await hash.hash_ip(ip, env.session_secret())

  if (!refreshed) {
    audit.audit_log({
      event   : 'auth.whitelist_init',
      ip_hash,
      metadata: { result: 'heartbeat_session_expired', session_id },
    })
    // - drain any pending messages (e.g. kick toast from immediate shutdown action) so they - \\
    // - aren't stuck in DB forever. loader can read __messages even on 401 to show the reason. - \\
    const __final_msgs = await outbound.outbound_drain_for_session(session_id).catch(() => [] as string[])
    return NextResponse.json(
      { ...models.err_response('Session expired', 'SESSION_EXPIRED'), __messages: __final_msgs },
      { status: 401, headers: hdrs },
    )
  }

  // - drain pending toast messages enqueued by the bot's /message_session endpoint - \\
  // - non-fatal: drain helper swallows errors → empty array, heartbeat path stays unbreakable - \\
  const __messages = await outbound.outbound_drain_for_session(session_id)

  const response: heartbeat_response = {
    __status    : 'ok',
    __expires_at: refreshed.expires_at,
    __messages,
  }

  return NextResponse.json(models.ok_response(response), { status: 200, headers: hdrs })

}

/**
 * @description POST /api/v8/heartbeat — legacy entry. body: { session_id, ts, hwid }.
 *   kept for backward compatibility with loaders that still POST. new loaders prefer GET so the
 *   request can ride a simpler HTTP shim and avoid POST-rate-limit churn during fallback.
 * @param {NextRequest} req
 * @returns {Promise<NextResponse>}
 */
export async function handle_heartbeat(req: NextRequest): Promise<NextResponse> {

  const guard = middleware.guard_request(req, { require_json: true })
  if (!guard.ok) {
    return NextResponse.json(models.err_response(guard.error, 'BAD_REQUEST'), { status: 400 })
  }

  let body: unknown
  try { body = await req.json() }
  catch { return NextResponse.json(models.err_response('Invalid JSON', 'BAD_REQUEST'), { status: 400 }) }

  const parsed = __schema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json(models.err_response('Invalid payload', 'VALIDATION'), { status: 400 })
  }

  return __handle(req, parsed.data)

}

/**
 * @description GET /api/v8/heartbeat?session_id=&ts=&hwid= — primary HTTP fallback when the
 *   loader's executor doesn't expose a WebSocket library. GET keeps the request idempotent and
 *   side-steps any POST-specific middleware/rate buckets that exist on the platform.
 * @param {NextRequest} req
 * @returns {Promise<NextResponse>}
 */
export async function handle_heartbeat_get(req: NextRequest): Promise<NextResponse> {

  const __qs = req.nextUrl.searchParams
  const __ts = parseInt(__qs.get('ts') ?? '', 10)
  const parsed = __schema.safeParse({
    session_id: __qs.get('session_id') ?? '',
    ts        : Number.isFinite(__ts) ? __ts : -1,
    hwid      : __qs.get('hwid') ?? '',
  })
  if (!parsed.success) {
    return NextResponse.json(models.err_response('Invalid payload', 'VALIDATION'), { status: 400 })
  }

  return __handle(req, parsed.data)

}
