// - custom Next.js server: hosts both the App Router HTTP routes AND a WebSocket server on the   - \\
// - same port. all non-`/ws/*` requests are passed straight to Next.js — every existing route    - \\
// - keeps working unchanged. WebSocket upgrade is gated by a per-session token issued at /start  - \\
// - and stashed on session.metadata.ws_token; the token never leaves the encrypted /start payload. - \\
//
// - run with `npm run dev:ws` (dev) or `npm run start:ws` (production). standard `next dev`/      - \\
// - `next start` still work — they just won't accept WebSocket upgrades.                          - \\

// - must be first: installs globalThis.AsyncLocalStorage before any Next module loads - \\
import '@/lib/als_polyfill'

import { createServer }              from 'node:http'
import type { Duplex }               from 'node:stream'
import { parse }                     from 'node:url'
import { timingSafeEqual, createHash, randomUUID } from 'node:crypto'
import { WebSocketServer, type RawData, type WebSocket as WS } from 'ws'
import next                          from 'next'
import * as sessions_dal             from '@core/database/dal/sessions'
import * as outbound                 from '@core/database/dal/outbound_messages'
import {
  register_socket,
  unregister_socket,
  pump_session,
  notify_generation_shutdown,
  acknowledge_terminal_delivery,
  notify_ping,
  notify_ready,
  update_last_pong,
  is_app_alive,
  is_authenticated_duplicate,
  is_token_revocation_pending,
  ws_count,
}                                    from '@core/realtime/ws_registry'
import {
  pf_ws_register,
  pf_ws_unregister,
  pf_ws_send,
  pf_ws_is_alive,
  pf_ws_touch_pong,
  start_pet_finder_rt_subscriber,
}                                    from '@core/realtime/pet_finder_hub'
import { handle_pf_ws_frame,
         pf_ws_sealer }             from '@/controller/v1/pet_finder/v1.pet_finder_ws.controller'
import { pf_key_is_valid }           from '@core/auth/key_validity'
import { record_v9_debug_snapshot,
         type v9_debug_snapshot }    from '@/controller/v9/v9.dbg.controller'
import {
  record_request,
  record_http,
  push_console,
  push_sample,
  read_history,
  read_console,
}                                    from '@core/observability/runtime_stats'
import { ak1_decrypt }               from '@core/crypto/ak1'
import { get_redis,
         get_redis_subscriber }      from '@core/cache/redis'
import { assert_redis_session_safety } from '@core/cache/redis_health'
import * as rate_limit                from '@core/security/rateLimit'
import * as active_session_policy     from '@core/security/active_session_policy'
import * as active_session_terminal   from '@core/security/active_session_terminal'
import { __EXEC_LOG_CHANNEL,
         record_ws_event,
         record_ws_msg }             from '@core/cache/exec_log'
import { start_regional_invalidation_subscriber } from '@core/cache/regional_invalidation'
import * as ws_admission             from '@core/realtime/ws_upgrade_admission'
import { account_by_id }             from '@core/database/dal/accounts'
import { __OPERATOR_DISCORD_ID,
         __hb_extend_s }             from '@/lib/constants'
import * as jose                     from 'jose'

// - short stable hash of a client IP for the WS event log (never store raw IPs). - \\
function __wsip_hash(ip: string): string {

  try { return createHash('sha256').update(ip).digest('hex').slice(0, 16) } catch { return '' }

}

function __end_duplicate_upgrade(socket: Duplex): void {

  try {
    socket.end('HTTP/1.1 409 Conflict\r\nConnection: close\r\nContent-Length: 0\r\n\r\n')
  } catch { try { socket.destroy() } catch { /* drop */ } }

}

const __dev       = process.env.NODE_ENV !== 'production'
const __port      = Number(process.env.PORT ?? 3000)
const __hostname  = process.env.HOSTNAME ?? '0.0.0.0'
// - bind the socket to loopback only; nginx reverse-proxies to 127.0.0.1:__port. BIND_HOST overrides. - \\
const __bind_host = process.env.BIND_HOST ?? '127.0.0.1'

// - ws path: /ws/session/<session_uuid>?token=<ws_token> - \\
const __ws_path_re = /^\/ws\/session\/([0-9a-fA-F-]{36})\/?$/
const __max_ws_debug_payload           = 8 * 1024
const __max_ws_frame_payload           = 64 * 1024
const __ws_frame_budget_window_ms      = 10_000
const __ws_frame_budget_kib            = 256
const __ws_tick_ms                     = 25_000
const __ws_session_refresh_min_ms      = 90_000
const __ws_session_refresh_jitter_ms   = 30_000
const __ws_session_refresh_headroom_ms = 120_000

function __next_ws_session_refresh_at(expires_at: number): number {

  const __now             = Date.now()
  const __cadence         = __ws_session_refresh_min_ms
    + Math.floor(Math.random() * __ws_session_refresh_jitter_ms)
  const __expiry_deadline = expires_at * 1000 - __ws_session_refresh_headroom_ms

  return Math.min(__now + __cadence, Math.max(__now, __expiry_deadline))

}

function __raw_ws_frame_bytes(data: RawData): number {

  if (typeof data === 'string') return Buffer.byteLength(data, 'utf8')
  if (Array.isArray(data)) return data.reduce((total, chunk) => total + chunk.byteLength, 0)
  return data.byteLength

}

function __read_loader_ws_frame(

  session_id: string,
  ws        : WS,
  data      : RawData,
  is_binary : boolean,

): string | null {

  if (is_binary) {
    try { ws.close(1003, 'binary_frames_unsupported') } catch { /* drop */ }
    return null
  }

  const bytes = __raw_ws_frame_bytes(data)
  if (bytes <= 0 || bytes > __max_ws_frame_payload) {
    try { ws.close(1009, 'frame_too_large') } catch { /* drop */ }
    return null
  }

  const cost = Math.max(1, Math.ceil(bytes / 1024))
  if (!rate_limit.check_rate_limit(
    `ws_frame:${session_id}`,
    __ws_frame_budget_window_ms,
    __ws_frame_budget_kib,
    cost,
  ).allowed) {
    try { ws.close(1008, 'frame_rate_limited') } catch { /* drop */ }
    return null
  }

  if (typeof data === 'string') return data
  if (Array.isArray(data)) return Buffer.concat(data).toString('utf8')
  if (data instanceof ArrayBuffer) return Buffer.from(data).toString('utf8')
  return data.toString('utf8')

}

// - isolated customer-E2E fault seam. every gate must match before a live authenticated session - \\
// - can claim it; production traffic cannot activate it accidentally from the mode flag alone.   - \\
const __e2e_ws_fault_uuid_re       = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
const __e2e_ws_fault_mode          = process.env.E2E_WS_FAULT_MODE ?? ''
const __e2e_ws_fault_script_id     = process.env.E2E_WS_FAULT_SCRIPT_ID ?? ''
const __e2e_ws_fault_user_id       = process.env.E2E_WS_FAULT_USER_ID ?? ''
const __e2e_ws_fault_job_id        = process.env.E2E_WS_FAULT_JOB_ID ?? ''
const __e2e_ws_fault_not_before_ms = Number.parseInt(process.env.E2E_WS_FAULT_NOT_BEFORE_MS ?? '', 10)
const __e2e_ws_fault_block_raw     = Number.parseInt(process.env.E2E_WS_FAULT_BLOCK_MS ?? '', 10)
const __e2e_ws_fault_block_ms      = Math.min(
  35_000,
  Math.max(25_000, Number.isFinite(__e2e_ws_fault_block_raw) ? __e2e_ws_fault_block_raw : 30_000),
)
const __e2e_ws_fault_drop_delay_ms = 150
const __e2e_ws_fault_enabled       = process.env.NODE_ENV !== 'production'
  && process.env.LOADER_CUSTOMER_E2E_RUNTIME === '1'
  && __e2e_ws_fault_mode === 'ready-drop-recover'
  && __e2e_ws_fault_uuid_re.test(__e2e_ws_fault_script_id)
  && __e2e_ws_fault_uuid_re.test(__e2e_ws_fault_user_id)
  && __e2e_ws_fault_uuid_re.test(__e2e_ws_fault_job_id)
  && Number.isSafeInteger(__e2e_ws_fault_not_before_ms)
  && __e2e_ws_fault_not_before_ms > 0

let __e2e_ws_fault_claimed_session: string | null = null
let __e2e_ws_fault_block_until     = 0
let __e2e_ws_fault_consumed        = false

// !!! Per-session brute-force counter keyed by session and source prefix. !!! \\
// - per-IP rate limit alone leaks: attacker rotating IPs (cheap on residential botnets) can grind the - \\
// - token. the bounded source-specific bucket rejects repeated mismatches without mutating the victim's - \\
// - authenticated session. memory remains bounded by __WS_FAIL_CAP via FIFO eviction.                    - \\
const __WS_FAIL_WINDOW_MS = 5 * 60_000
const __WS_FAIL_THRESHOLD = 10
const __WS_FAIL_CAP       = 10_000
const __ws_session_fails  = new Map<string, { count: number; reset_at: number }>()

function __ws_fail_evict_if_full(): void {

  if (__ws_session_fails.size < __WS_FAIL_CAP) return
  const __oldest = __ws_session_fails.keys().next().value
  if (__oldest) __ws_session_fails.delete(__oldest)

}

// - short prefix of the IP — cheap bucket separator. NOT a security primitive (no hash, no salt),  - \\
// - just enough to put traffic from different sources into different fail buckets. v4 ipv6: prefix - \\
// - already truncates an attacker's residential proxy rotation to ~/64 buckets which is fine; the   - \\
// - point is "don't let one IP burn another IP's budget".                                           - \\
function __ws_ip_bucket(ip: string): string {
  // - IPv4: keep full address. ipv6: keep first 4 hex groups (/64) so the same ISP-prefix lands in - \\
  // - the same bucket. unknown / parse-failure: use literal string (single bucket for the unknowns). - \\
  if (ip.includes(':')) {
    const __parts = ip.split(':').slice(0, 4)
    return __parts.join(':')
  }
  return ip
}

function __ws_record_fail(session_id: string, ip: string): number {

  const __now = Date.now()
  __ws_fail_evict_if_full()
  const __key = `${session_id}:${__ws_ip_bucket(ip)}`
  const __cur = __ws_session_fails.get(__key)
  if (!__cur || __cur.reset_at < __now) {
    __ws_session_fails.set(__key, { count: 1, reset_at: __now + __WS_FAIL_WINDOW_MS })
    return 1
  }
  __cur.count++
  return __cur.count

}

function __ws_clear_fails(session_id: string, ip: string): void {

  __ws_session_fails.delete(`${session_id}:${__ws_ip_bucket(ip)}`)

}

function __ws_get_fails(session_id: string, ip: string): { count: number; reset_at: number } | undefined {

  return __ws_session_fails.get(`${session_id}:${__ws_ip_bucket(ip)}`)

}

// !!! OPERATOR EXEC-LOG CHANNEL — cookie-authed, READ-ONLY live push (separate from the loader WS) !!! \\
// - connected operator dashboard sockets. broadcast target for every published exec-log entry.        - \\
const __exec_log_sockets    = new Set<WS>()
let   __exec_log_sub_started = false

/**
 * @description verify the dashboard session cookie from a raw upgrade request (no NextRequest here).
 *   parses `__atmc__sess__` out of the Cookie header + jose.jwtVerify. mirrors core/security/cookie_session.
 * @param {string | undefined} cookie_header
 * @returns {Promise<string | null>} account id (sub) or null
 */
async function __verify_session_cookie(cookie_header: string | undefined): Promise<string | null> {

  if (!cookie_header) return null
  const __m     = /(?:^|;\s*)__atmc__sess__=([^;]+)/.exec(cookie_header)
  const __token = __m?.[1]
  if (!__token) return null
  try {
    // - read JWT_SECRET directly from process.env — do NOT import @/lib/env here: it evaluates       - \\
    // - build-time NEXT_PUBLIC_* vars at module load and throws in the custom server's runtime.       - \\
    const __secret    = new TextEncoder().encode(process.env.JWT_SECRET ?? 'dev-secret-change-me')
    const { payload } = await jose.jwtVerify(decodeURIComponent(__token), __secret, { algorithms: ['HS256'] })
    return typeof payload.sub === 'string' && payload.sub.length > 0 ? payload.sub : null
  } catch {
    return null
  }

}

/**
 * @description start the Redis subscriber ONCE; broadcast every published exec-log entry to connected
 *   operator sockets. no-op when Redis is absent (the page falls back to polling).
 * @returns {void}
 */
function __ensure_exec_log_subscriber(): void {

  if (__exec_log_sub_started) return
  const __sub = get_redis_subscriber()
  if (!__sub) return
  __exec_log_sub_started = true
  __sub.subscribe(__EXEC_LOG_CHANNEL).catch((e: Error) => console.log('[ - SERVER - ] execlog subscribe failed:', e.message))
  __sub.on('message', (_channel: string, payload: string) => {
    for (const __ws of __exec_log_sockets) {
      if (__ws.readyState === __ws.OPEN) {
        try { __ws.send(payload) } catch { /* drop dead socket */ }
      }
    }
  })

}

// !!! OPERATOR SYSTEM CHANNEL — cookie-authed, READ-ONLY live push of runtime metrics + console !!! \\
// - server.ts is the SOLE writer of these stats (RPS counter + console patch + metric sampler all   - \\
// - live in THIS process), so we broadcast straight to connected operator sockets — no Redis pub/sub - \\
// - needed (unlike the exec-log channel whose writers sit in separate Next route bundles).            - \\
const __system_sockets = new Set<WS>()

// - console lines micro-batched and flushed at the END of the current event-loop tick (setImmediate) - \\
// - so the operator console is effectively REALTIME (no fixed delay) while a synchronous burst still   - \\
// - coalesces into one frame. only filled while an operator is watching.                                - \\
let __console_buf: unknown[] = []
let __console_flush_scheduled = false

function __flush_console(): void {

  __console_flush_scheduled = false
  if (__console_buf.length === 0) return
  const __lines = __console_buf
  __console_buf = []
  if (__system_sockets.size > 0) __broadcast_system(JSON.stringify({ type: 'console', lines: __lines }))

}

/**
 * @description fan a JSON payload out to every connected System-tab socket. dead sockets skipped.
 * @param {string} payload
 * @returns {void}
 */
function __broadcast_system(payload: string): void {

  for (const __ws of __system_sockets) {
    if (__ws.readyState === __ws.OPEN) {
      try { __ws.send(payload) } catch { /* drop dead socket */ }
    }
  }

}

/**
 * @description patch console.log/warn/error so every line ALSO lands in the runtime ring (operator
 *   console viewer) + the live WS buffer. originals still fire so stdout / pm2 logs are unchanged.
 *   must never throw or recurse — no console.* call inside the capture path.
 * @returns {void}
 */
function __install_console_capture(): void {

  const __orig_log   = console.log.bind(console)
  const __orig_warn  = console.warn.bind(console)
  const __orig_error = console.error.bind(console)

  const __cap = (level: 'log' | 'warn' | 'error', orig: (...a: unknown[]) => void) =>
    (...args: unknown[]): void => {
      orig(...args)
      try {
        const __line = push_console(level, args)
        if (__system_sockets.size > 0) {
          __console_buf.push(__line)
          if (!__console_flush_scheduled) { __console_flush_scheduled = true; setImmediate(__flush_console) }
        }
      } catch { /* logging capture must never break logging */ }
    }

  console.log   = __cap('log',   __orig_log)
  console.warn  = __cap('warn',  __orig_warn)
  console.error = __cap('error', __orig_error)

}

async function __boot() {

  // - install console capture FIRST so even Next's prepare()/boot logs land in the operator viewer. - \\
  __install_console_capture()

  const __next_app = next({ dev: __dev, hostname: __hostname, port: __port })
  const __handle   = __next_app.getRequestHandler()

  await __next_app.prepare()

  // - regional: start cross-region cache-invalidation subscriber sekali per boot (no-op kalau          - \\
  // - regional_auth OFF). tiap box regional evict cache lokalnya pas dashboard SG mutate project/script. - \\
  start_regional_invalidation_subscriber()

  // - pet finder realtime: start the `pf:rt` fanout subscriber once per boot so a sync on ANY node     - \\
  // - pushes a live `match` to the local WS subscribers it matches. no-op without Redis (feature off).  - \\
  start_pet_finder_rt_subscriber()

  // - Next.js owns its own upgrade endpoints (HMR `_next/webpack-hmr`, on-demand entries, etc).      - \\
  // - Forwarding non-/ws/* upgrades to this handler keeps Fast Refresh + dev runtime alive — without - \\
  // - it the dev client never hydrates and every interactive element on the page becomes inert.      - \\
  // - MUST be obtained after prepare() — getUpgradeHandler asserts the server has been initialised. - \\
  const __next_upgrade = __next_app.getUpgradeHandler()

  // - parse(req.url, true) is required so Next.js sees query params + dynamic segments. - \\
  // - without it API routes mounted under /api/* may 404 in dev mode.                    - \\
  const __http = createServer((req, res) => {
    // - operator System tab: RPS counter + per-response analytics (top API / status / region). - \\
    record_request()
    const __req_t0 = Date.now()
    res.on('finish', () => {
      try {
        const __xff = req.headers['x-forwarded-for']
        const __ip  = (typeof __xff === 'string' ? (__xff.split(',')[0] ?? '').trim() : '')
                      || (typeof req.headers['cf-connecting-ip'] === 'string' ? req.headers['cf-connecting-ip'] : '')
                      || req.socket.remoteAddress || ''
        const __cc  = req.headers['cf-ipcountry'] || req.headers['x-vercel-ip-country'] || req.headers['x-country-code'] || ''
        const __ua  = typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'] : ''
        const __auth = req.headers['authorization']
        const __key  = (typeof __auth === 'string' && __auth.toLowerCase().startsWith('bearer ')) ? __auth.slice(7).trim() : ''
        record_http(req.method ?? 'GET', req.url ?? '/', res.statusCode, typeof __cc === 'string' ? __cc : '', __ip, Date.now() - __req_t0, __ua, __key)
      } catch { /* analytics must never affect a response */ }
    })
    const __parsed_url = parse(req.url ?? '/', true)
    void __handle(req, res, __parsed_url)
  })

  const __wss = new WebSocketServer({
    noServer         : true,
    perMessageDeflate: false,
    maxPayload       : __max_ws_frame_payload,
  })

  __http.on('upgrade', (req, socket, head) => {

    const __url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`)

    // - operator exec-log channel: cookie-authed (NOT ws_token), READ-ONLY push. handled here, before - \\
    // - the loader-session match below. verify cookie + operator discord_id inline (WS upgrades bypass  - \\
    // - middleware). reuses a per-IP upgrade rate-limit.                                                 - \\
    if (__url.pathname === '/ws/exec-logs') {
      const __xff_e = req.headers['x-forwarded-for']
      const __ip_e  = typeof __xff_e === 'string' && __xff_e.length > 0
                        ? (__xff_e.split(',')[0]?.trim() ?? req.socket.remoteAddress ?? 'unknown')
                        : (req.socket.remoteAddress ?? 'unknown')
      if (!rate_limit.check_rate_limit(`ws_execlog:${__ip_e}`, 60_000, 10).allowed) { socket.destroy(); return }
      void (async () => {
        try {
          const __sub_id = await __verify_session_cookie(req.headers.cookie)
          if (!__sub_id) { socket.destroy(); return }
          const __acct = await account_by_id(__sub_id).catch(() => null)
          if (!__acct || __acct.discord_id !== __OPERATOR_DISCORD_ID) { socket.destroy(); return }
          __wss.handleUpgrade(req, socket, head, (ws) => {
            __exec_log_sockets.add(ws)
            ws.on('close', () => __exec_log_sockets.delete(ws))
            ws.on('error', () => __exec_log_sockets.delete(ws))
            ws.on('message', () => { /* read-only channel — ignore all inbound frames */ })
            __ensure_exec_log_subscriber()
          })
        } catch { try { socket.destroy() } catch { /* drop */ } }
      })()
      return
    }

    // - operator System-tab channel: cookie-authed (NOT ws_token), READ-ONLY push of runtime    - \\
    // - metrics + console. same gate as /ws/exec-logs. server.ts broadcasts to these directly.   - \\
    if (__url.pathname === '/ws/system') {
      const __xff_s = req.headers['x-forwarded-for']
      const __ip_s  = typeof __xff_s === 'string' && __xff_s.length > 0
                        ? (__xff_s.split(',')[0]?.trim() ?? req.socket.remoteAddress ?? 'unknown')
                        : (req.socket.remoteAddress ?? 'unknown')
      if (!rate_limit.check_rate_limit(`ws_system:${__ip_s}`, 60_000, 10).allowed) { socket.destroy(); return }
      void (async () => {
        try {
          const __sub_id = await __verify_session_cookie(req.headers.cookie)
          if (!__sub_id) { socket.destroy(); return }
          const __acct = await account_by_id(__sub_id).catch(() => null)
          if (!__acct || __acct.discord_id !== __OPERATOR_DISCORD_ID) { socket.destroy(); return }
          __wss.handleUpgrade(req, socket, head, (ws) => {
            __system_sockets.add(ws)
            ws.on('close', () => __system_sockets.delete(ws))
            ws.on('error', () => __system_sockets.delete(ws))
            ws.on('message', () => { /* read-only channel — ignore all inbound frames */ })
            // - snapshot awal: history + console terakhir biar tab langsung keisi tanpa nunggu REST. - \\
            try { ws.send(JSON.stringify({ type: 'snapshot', history: read_history(), console: read_console(500) })) }
            catch { /* drop */ }
          })
        } catch { try { socket.destroy() } catch { /* drop */ } }
      })()
      return
    }

    // - Pet Finder realtime channel: k-gated (NOT ws_token — pet finder has no session). the `k` rides - \\
    // - in the query just like the HTTP path; every frame is additionally sealed (AK1 + envelope) so a   - \\
    // - non-key holder can't talk on the socket. validity is checked (cached) before accepting; invalid  - \\
    // - keys never get a socket. Redis-only: no Redis → feature off → refuse so the hub stays on HTTP.    - \\
    if (__url.pathname === '/ws/pet_finder') {
      const __xff_p = req.headers['x-forwarded-for']
      const __ip_p  = typeof __xff_p === 'string' && __xff_p.length > 0
                        ? (__xff_p.split(',')[0]?.trim() ?? req.socket.remoteAddress ?? 'unknown')
                        : (req.socket.remoteAddress ?? 'unknown')
      if (!rate_limit.check_rate_limit(`ws_pf:${__ip_p}`, 60_000, 120).allowed) { socket.destroy(); return }
      const __pf_k = __url.searchParams.get('k') ?? ''
      if (__pf_k.length !== 32) { socket.destroy(); return }
      if (!get_redis())         { socket.destroy(); return }
      void (async () => {
        try {
          if (!(await pf_key_is_valid(__pf_k))) { socket.destroy(); return }
          __wss.handleUpgrade(req, socket, head, (ws) => {
            const __pf_id = randomUUID()
            const __conn  = pf_ws_register(__pf_id, ws, pf_ws_sealer(__pf_k), __pf_k.slice(0, 16))
            if (!__conn) { try { ws.close(1013, 'overloaded') } catch { /* drop */ }; return }
            console.log(`[ - SERVER - ] PF-WS connect id=${__pf_id.slice(0, 8)}… (total live=${ws_count()}+pf)`)

            // - protocol-level pong (auto-sent by the client lib in reply to ws.ping()) also refreshes  - \\
            // - liveness, so a TCP-healthy socket isn't reaped on a transient app-frame hiccup.          - \\
            ws.on('pong', () => pf_ws_touch_pong(__conn))

            // - 25s tick: app-level ping + liveness gate + periodic key re-validation. a vanished client - \\
            // - (crash / netdrop, no FIN) leaves the socket OPEN for minutes — pf_ws_is_alive goes false  - \\
            // - after ~60s of no frame, then we terminate the zombie. re-validating the key closes the    - \\
            // - socket soon after it's banned/expired/revoked — without it a long-lived socket would      - \\
            // - outlive revocation for its whole lifetime. only every 5th tick (~2min) so idle sockets    - \\
            // - don't each hit Redis every 25s; revocation still lands well inside the HTTP path's window. - \\
            let __pf_tick = 0
            const __pf_ping_iv = setInterval(() => {
              if (ws.readyState !== ws.OPEN) { clearInterval(__pf_ping_iv); return }
              if (!pf_ws_is_alive(__conn)) {
                try { ws.terminate() } catch { /* best-effort */ }
                clearInterval(__pf_ping_iv)
                return
              }
              try { ws.ping() } catch { /* drop */ }
              pf_ws_send(__conn, { t: 'ping' })
              // - revoked/banned/expired key → drop the socket (cached check; the client falls to HTTP, - \\
              // - where the same validity gate then rejects it). - \\
              if (++__pf_tick % 5 === 0) {
                void pf_key_is_valid(__pf_k).then((__ok) => {
                  if (!__ok) { try { ws.close(1008, 'key_revoked') } catch { /* drop */ } }
                }).catch(() => { /* best-effort — never let a Redis blip kill a live socket */ })
              }
            }, 25_000)

            ws.on('close', () => { clearInterval(__pf_ping_iv); pf_ws_unregister(__pf_id) })
            ws.on('error', () => { clearInterval(__pf_ping_iv); pf_ws_unregister(__pf_id) })

            // - inbound frames: AK1+envelope sealed `{t,...}`. size-capped (mirrors the HTTP `d` cap +    - \\
            // - headroom for a 50-pet sync). the controller opens + dispatches; bad/replayed frames drop. - \\
            ws.on('message', (data) => {
              const __raw = typeof data === 'string' ? data : data.toString()
              if (!__raw || __raw.length === 0 || __raw.length > 16 * 1024) return
              void handle_pf_ws_frame(__conn, __pf_k, __raw).catch(() => { /* drop */ })
            })
          })
        } catch { try { socket.destroy() } catch { /* drop */ } }
      })()
      return
    }

    // - only our routes match `/ws/session/<uuid>`; every other upgrade (HMR, on-demand entries, - \\
    // - turbopack, etc) MUST be forwarded to Next.js's own handler or the dev runtime breaks.    - \\
    const __m = __ws_path_re.exec(__url.pathname)
    if (!__m) {
      void __next_upgrade(req, socket, head)
      return
    }

    const __session_id = __m[1]
    const __token      = __url.searchParams.get('token') ?? ''

    if (__token.length === 0 || __token.length > 256) {
      console.log(`[ - SERVER - ] WS upgrade rejected: bad token length=${__token.length}`)
      socket.destroy()
      return
    }

    // - rate-limit WS upgrade attempts per-IP — a LOOSE anti-flood guard only. the real ws_token       - \\
    // - brute-force gate is the per-session counter below (10 fails/5min → force-expire) + the          - \\
    // - unguessable UUID session_id. the old 5/min cap punished shared carrier NAT: many legit mobile   - \\
    // - users sit behind ONE CGNAT IP, so they couldn't all upgrade in a minute and most fell back to   - \\
    // - HTTP (this is the dominant server-side reason WS adoption was low). 120/min is generous for      - \\
    // - shared NAT while still bounding a single-IP flood. in-memory bucket (same as rateLimit.ts).      - \\
    const __xff = req.headers['x-forwarded-for']
    const __ip  = typeof __xff === 'string' && __xff.length > 0
                    ? (__xff.split(',')[0]?.trim() ?? req.socket.remoteAddress ?? 'unknown')
                    : (req.socket.remoteAddress ?? 'unknown')

    // - a healthy session owner makes every new candidate redundant. reject these before the main - \\
    // - shared-NAT bucket so a legacy duplicate supervisor cannot starve unrelated reconnects.    - \\
    if (is_authenticated_duplicate(__session_id, __token)) {
      const __duplicate_rl = rate_limit.check_rate_limit(`ws_duplicate:${__ip}`, 60_000, 600)
      if (__duplicate_rl.allowed) __end_duplicate_upgrade(socket)
      else socket.destroy()
      return
    }

    const __rl  = rate_limit.check_rate_limit(`ws_upgrade:${__ip}`, 60_000, 120)
    if (!__rl.allowed) {
      console.log(`[ - SERVER - ] WS upgrade rate-limited ip=${__ip}`)
      socket.destroy()
      return
    }

    if (is_token_revocation_pending(__session_id)) {
      socket.destroy()
      return
    }

    // - Reject a source bucket that exhausted its token-mismatch budget without mutating the session. - \\
    const __existing_fail = __ws_get_fails(__session_id, __ip)
    if (__existing_fail && __existing_fail.count >= __WS_FAIL_THRESHOLD && __existing_fail.reset_at > Date.now()) {
      console.log(`[ - SERVER - ] WS upgrade rejected: session ${__session_id} burned brute-force budget (${__existing_fail.count} fails)`)
      record_ws_event({ event: 'reject', reason: 'ws_brute_force', session_id: __session_id, ip_hash: __wsip_hash(__ip), detail: `${__existing_fail.count} failed token validations` })
      socket.destroy()
      return
    }

    // - token validation runs against the same sessions row that the loader auth flow created. - \\
    // - we accept the upgrade only after the token matches metadata.ws_token.                  - \\
    void (async () => {
      try {

        if (is_token_revocation_pending(__session_id)) {
          socket.destroy()
          return
        }

        const __policy_mode = active_session_policy.get_active_session_policy_mode()
        const __row         = await sessions_dal.session_get_for_policy_admission(__session_id)
        if (!__row) {
          console.log(`[ - SERVER - ] WS upgrade rejected: session ${__session_id} not found / expired`)
          record_ws_event({ event: 'reject', reason: 'ws_no_session', session_id: __session_id, ip_hash: __wsip_hash(__ip) })
          socket.destroy(); return
        }
        if (__policy_mode !== 'on' && __row.expires_at <= Math.floor(Date.now() / 1000)) {
          console.log(`[ - SERVER - ] WS upgrade rejected: session ${__session_id} expired`)
          record_ws_event({ event: 'reject', reason: 'ws_no_session', session_id: __session_id, ip_hash: __wsip_hash(__ip) })
          socket.destroy(); return
        }
        if (!__row.started) {
          console.log(`[ - SERVER - ] WS upgrade rejected: session ${__session_id} exists but not started`)
          record_ws_event({ event: 'reject', reason: 'ws_not_started', session_id: __session_id, ip_hash: __wsip_hash(__ip) })
          socket.destroy(); return
        }

        const __meta     = (__row.metadata ?? {}) as Record<string, unknown>
        const __expected = typeof __meta.ws_token === 'string' ? __meta.ws_token : null
        const __key      = typeof __meta.key      === 'string' ? __meta.key      : null
        if (!__expected) {
          console.log(`[ - SERVER - ] WS upgrade rejected: session ${__session_id} has no ws_token in metadata (re-execute the loader to issue one)`)
          record_ws_event({ event: 'reject', reason: 'ws_no_token', session_id: __session_id, ip_hash: __wsip_hash(__ip) })
          socket.destroy(); return
        }
        // - SECURITY: timingSafeEqual avoids byte-by-byte early-exit timing leaks that `!==` has  - \\
        // - on string compare. length mismatch is OK to short-circuit — ws_token is fixed-format   - \\
        // - (24 raw bytes → 32 base64url chars), so length leakage is irrelevant.                   - \\
        const __exp_buf = Buffer.from(__expected, 'utf8')
        const __tok_buf = Buffer.from(__token,    'utf8')
        if (__exp_buf.length !== __tok_buf.length || !timingSafeEqual(__exp_buf, __tok_buf)) {
          const __fails = __ws_record_fail(__session_id, __ip)
          console.log(`[ - SERVER - ] WS upgrade rejected: token mismatch for session ${__session_id} fails=${__fails}`)
          record_ws_event({ event: 'reject', reason: 'ws_token_mismatch', session_id: __session_id, ip_hash: __wsip_hash(__ip), detail: `attempt ${__fails}` })
          socket.destroy(); return
        }
        // - successful token validation: clear the (session, ip) fail counter so a legit reconnect - \\
        // - from this source doesn't inherit leftover fails. other IPs' buckets stay intact.        - \\
        __ws_clear_fails(__session_id, __ip)
        if (!__key) {
          console.log(`[ - SERVER - ] WS upgrade rejected: session ${__session_id} missing metadata.key (cannot encrypt outgoing frames)`)
          socket.destroy(); return
        }

        // - apply the deterministic drop only to the exact disposable fixture. this check stays - \\
        // - after every authentication gate so unauthenticated probes cannot claim or consume it. - \\
        const __fault_matches = __e2e_ws_fault_enabled
          && __row.script_id === __e2e_ws_fault_script_id
          && __row.user_id === __e2e_ws_fault_user_id
          && __meta.job_id === __e2e_ws_fault_job_id
          && Date.parse(__row.created_at) >= __e2e_ws_fault_not_before_ms

        if (
          __fault_matches
          && __e2e_ws_fault_claimed_session === __session_id
          && __e2e_ws_fault_block_until > Date.now()
        ) {
          console.log(`[ - SERVER - ] E2E WS recovery window blocked an authenticated reconnect session=${__session_id.slice(0, 8)}...`)
          socket.destroy(); return
        }

        // - keep a healthy authenticated owner stable. duplicate loader supervisors must not close - \\
        // - each other and amplify into a reconnect storm; stale or absent owners remain replaceable. - \\
        if (!ws_admission.claim_ws_upgrade(__session_id, is_app_alive(__session_id))) {
          __end_duplicate_upgrade(socket)
          return
        }

        console.log(`[ - SERVER - ] WS upgrade accepted session=${__session_id}`)
        record_ws_event({ event: 'connect', reason: 'ws_open', session_id: __session_id, ip_hash: __wsip_hash(__ip) })

        // - captured at accept time — available in the 25s tick if the session is force-expired - \\
        const __connect_project_id = __row.project_id ?? null

        try { __wss.handleUpgrade(req, socket, head, (ws) => {
          let __failure_cleanup : (() => void) | null = null
          void (async () => {

          if (is_token_revocation_pending(__session_id)) {
            try { ws.close(1013, 'session_revoking') } catch { /* drop */ }
            return
          }
          if (!register_socket(__session_id, ws, __key, __token)) return

          let __socket_cleaned   = false
          let __claim_fault      = false
          let __ready_timer      : NodeJS.Timeout | undefined
          let __fault_drop_timer : NodeJS.Timeout | undefined
          let __ping_iv          : NodeJS.Timeout | undefined

          const __pre_policy_ack = (data: RawData, is_binary: boolean): void => {
            try {
              const __raw = __read_loader_ws_frame(__session_id, ws, data, is_binary)
              if (!__raw) return
              const __plain = ak1_decrypt(__raw, __key)
              if (!__plain) return
              const __envelope = JSON.parse(__plain) as { type?: unknown; payload?: unknown }
              if (__envelope.type !== 'kick_ack'
                  || typeof __envelope.payload !== 'string'
                  || !/^[0-9a-f]{24}$/.test(__envelope.payload)) return
              acknowledge_terminal_delivery(__session_id, __envelope.payload, ws)
            } catch { /* drop */ }
          }

          const __cleanup_socket = (): void => {
            if (__socket_cleaned) return
            __socket_cleaned = true
            ws.off('message', __pre_policy_ack)
            if (__ready_timer) {
              clearTimeout(__ready_timer)
              __ready_timer = undefined
            }
            if (__fault_drop_timer) {
              clearTimeout(__fault_drop_timer)
              __fault_drop_timer = undefined
            }
            if (__ping_iv) {
              clearInterval(__ping_iv)
              __ping_iv = undefined
            }
            if (
              __claim_fault
              && !__e2e_ws_fault_consumed
              && __e2e_ws_fault_claimed_session === __session_id
            ) __e2e_ws_fault_claimed_session = null
            unregister_socket(__session_id, ws)
          }
          __failure_cleanup = __cleanup_socket

          const __on_socket_close = (__code: number): void => {
            __cleanup_socket()
            // - Log genuine client disconnects; terminal and replacement closes are already recorded. - \\
            if (__code !== 4000 && __code !== 4001) {
              record_ws_event({ event: 'disconnect', reason: `close_${__code}`, session_id: __session_id, ip_hash: __wsip_hash(__ip), code: __code })
            }
          }

          const __on_socket_error = (): void => {
            __cleanup_socket()
          }

          ws.once('close', __on_socket_close)
          ws.once('error', __on_socket_error)
          ws.on('message', __pre_policy_ack)

          if (__policy_mode === 'shadow' && __connect_project_id) {
            await active_session_policy.stamp_shadow_session_authority(
              __session_id,
              __connect_project_id,
            )
          }

          let __connect_expiry = __row.expires_at
          if (__policy_mode === 'on') {
            if (!__connect_project_id) {
              __cleanup_socket()
              try { ws.close(1013, 'policy_unavailable') } catch { /* drop */ }
              return
            }
            const __policy = await active_session_policy.refresh_active_session_policy(
              __session_id,
              __connect_project_id,
              __hb_extend_s,
            )
            if (__policy.decision === 'unavailable') {
              __cleanup_socket()
              try { ws.close(1013, 'policy_unavailable') } catch { /* drop */ }
              return
            }
            if (__policy.decision === 'terminal') {
              const __terminal_input = {
                project_id: __connect_project_id,
                policy    : __policy,
                targets   : { session_ids: [__session_id], exact_count: 1, overflow: false },
              }
              // - A closed or superseded generation must use durable session delivery, not stale-only delivery. - \\
              if (__socket_cleaned || ws.readyState !== ws.OPEN) {
                __cleanup_socket()
                await active_session_terminal.dispatch_active_session_terminal(__terminal_input).catch(() => null)
                return
              }
              const __terminal_delivery = await active_session_terminal.dispatch_active_session_terminal({
                ...__terminal_input,
                expected_socket: ws,
              }).catch(() => null)
              if (__terminal_delivery?.stale_count) {
                await active_session_terminal.dispatch_active_session_terminal(__terminal_input).catch(() => null)
              }
              return
            }
            __connect_expiry = __policy.expires_at
          }

          let __next_session_refresh_at = __next_ws_session_refresh_at(__connect_expiry)
          if (__policy_mode !== 'on' && __next_session_refresh_at <= Date.now()) {
            const __refreshed = await sessions_dal.session_refresh(__session_id, __hb_extend_s)
            if (!__refreshed) throw new Error('session expired before websocket refresh')
            __connect_expiry          = __refreshed.expires_at
            __next_session_refresh_at = __next_ws_session_refresh_at(__connect_expiry)
          }

          ws.off('message', __pre_policy_ack)
          if (__socket_cleaned || ws.readyState !== ws.OPEN) {
            __cleanup_socket()
            return
          }
          __claim_fault = __fault_matches
            && !__e2e_ws_fault_consumed
            && __e2e_ws_fault_claimed_session === null
          if (__claim_fault) __e2e_ws_fault_claimed_session = __session_id
          __ready_timer = setTimeout(() => {
            const __ready_sent = notify_ready(__session_id, __connect_expiry, ws)
            if (!__claim_fault) return
            if (!__ready_sent) {
              if (!__e2e_ws_fault_consumed && __e2e_ws_fault_claimed_session === __session_id) {
                __e2e_ws_fault_claimed_session = null
              }
              return
            }
            __fault_drop_timer = setTimeout(() => {
              if (
                __e2e_ws_fault_consumed
                || __e2e_ws_fault_claimed_session !== __session_id
                || ws.readyState !== ws.OPEN
              ) return
              __e2e_ws_fault_consumed    = true
              __e2e_ws_fault_block_until = Date.now() + __e2e_ws_fault_block_ms
              console.log(`[ - SERVER - ] E2E WS recovery window started session=${__session_id.slice(0, 8)}... duration_ms=${__e2e_ws_fault_block_ms}`)
              try { ws.close(1012, 'e2e_ready_drop_recover') } catch { /* best-effort */ }
            }, __e2e_ws_fault_drop_delay_ms)
          }, 100)

          // - inbound WS frames from the loader. expected types:                                  - \\
          // -   `pong`        → reply to the 25s server ping; reset liveness clock.                - \\
          // -   `debug`       → one bounded daily performance snapshot on the existing channel.    - \\
          // -   `sessionkill` → LocalPlayer was removed from the Roblox game (PlayerRemoving /      - \\
          // -                   AncestryChanged) so the loader will never recover this session.     - \\
          // -                   delete the row immediately and notify any remaining listeners.       - \\
          // - all frames are AK1-encrypted with the same per-session key the loader used to encrypt; - \\
          // - silently drop anything that fails to decrypt or doesn't match the schema.              - \\
          ws.on('message', (data, is_binary) => {
            try {
              const __raw = __read_loader_ws_frame(__session_id, ws, data, is_binary)
              if (!__raw) return
              const __plain = ak1_decrypt(__raw, __key)
              if (!__plain) return
              const __env = JSON.parse(__plain) as { type?: unknown; payload?: unknown }
              if (!__env || typeof __env.type !== 'string') return
              if (__env.type === 'debug' &&
                  (typeof __env.payload !== 'string'
                   || Buffer.byteLength(__env.payload, 'utf8') > __max_ws_debug_payload)) return

              if (__env.type === 'pong') {
                update_last_pong(__session_id, ws)
                return
              }

              if (__env.type === 'kick_ack') {
                if (typeof __env.payload !== 'string' || !/^[0-9a-f]{24}$/.test(__env.payload)) return
                acknowledge_terminal_delivery(__session_id, __env.payload, ws)
                return
              }

              record_ws_msg({ direction: 'recv', type: __env.type, message: __plain, session_id: __session_id, ip_hash: __wsip_hash(__ip) })

              if (__env.type === 'debug') {
                const __snapshot = JSON.parse(__env.payload as string) as v9_debug_snapshot
                if (!__snapshot || typeof __snapshot !== 'object' || Array.isArray(__snapshot)) return
                void record_v9_debug_snapshot(__session_id, __row, __snapshot).catch(() => {})
                return
              }

              if (__env.type === 'sessionkill') {
                // - fire-and-forget: delete the row + flush registry. socket close runs in `on('close')`. - \\
                void (async () => {
                  const __notification = await notify_generation_shutdown(
                    __session_id,
                    '',
                    'sessionkill',
                    ws,
                  ).catch(() => ({ status: 'stale' as const, token_cleared: false }))
                  if (__notification.status === 'stale') return
                  try {
                    await sessions_dal.session_delete_by_id(__session_id)
                    console.log(`[ - SERVER - ] sessionkill received → row deleted session=${__session_id}`)
                  } catch (e) {
                    console.log(`[ - SERVER - ] sessionkill: delete failed for ${__session_id}:`, (e as Error).message)
                  }
                })()
                return
              }
            } catch { /* drop malformed frames */ }
          })

          // - drain anything queued before the loader connected (race between /start and ws connect) - \\
          void pump_session(__session_id)

          // - keep ping detection at 25s without writing postgres once per socket on every tick. - \\
          // - near-expiry rows refresh before ready; redis exposes metadata between writes.       - \\
          let __tick_in_flight = false
          __ping_iv = setInterval(() => {

            if (ws.readyState !== ws.OPEN) { clearInterval(__ping_iv); return }
            if (__tick_in_flight) return

            __tick_in_flight = true
            void (async () => {

              try {

                if (__policy_mode === 'on') {
                  if (!__connect_project_id) return
                  const __policy = await active_session_policy.refresh_active_session_policy(
                    __session_id,
                    __connect_project_id,
                    __hb_extend_s,
                  )
                  if (__policy.decision === 'unavailable') return
                  if (__policy.decision === 'terminal') {
                    await active_session_terminal.dispatch_active_session_terminal({
                      project_id     : __connect_project_id,
                      policy         : __policy,
                      targets        : { session_ids: [__session_id], exact_count: 1, overflow: false },
                      expected_socket: ws,
                    }).catch(() => null)
                    clearInterval(__ping_iv)
                    return
                  }
                  if (!is_app_alive(__session_id, ws)) {
                    console.log(`[ - SERVER - ] WS pong timeout → terminating zombie socket session=${__session_id}`)
                    try { ws.terminate() } catch { /* best-effort */ }
                    clearInterval(__ping_iv)
                    return
                  }
                  if (!notify_ping(__session_id, __policy.expires_at, ws)) {
                    clearInterval(__ping_iv)
                    return
                  }
                  try { ws.ping() } catch { clearInterval(__ping_iv); return }
                  void pump_session(__session_id).catch(() => {})
                  return
                }

                if (__policy_mode === 'shadow' && __connect_project_id) {
                  await active_session_policy.stamp_shadow_session_authority(
                    __session_id,
                    __connect_project_id,
                  )
                }
                if (!is_app_alive(__session_id, ws)) {
                  console.log(`[ - SERVER - ] WS pong timeout → terminating zombie socket session=${__session_id}`)
                  try { ws.terminate() } catch { /* best-effort */ }
                  clearInterval(__ping_iv)
                  return
                }

                const __refresh_due = Date.now() >= __next_session_refresh_at
                let __row           = await sessions_dal.session_get(__session_id)
                if (__row && __refresh_due) {
                  const __refreshed = await sessions_dal.session_refresh(__session_id, __hb_extend_s)
                  __row = __refreshed
                    ? { ...__row, expires_at: __refreshed.expires_at }
                    : null
                }
                if (!__row) {
                  const __policy = {
                    decision: 'terminal' as const,
                    reason  : 'session_expired' as const,
                    outcome : 'expired' as const,
                    payload : JSON.stringify({ k: 'expired' }),
                  }
                  if (__connect_project_id) {
                    await active_session_terminal.dispatch_active_session_terminal({
                      project_id     : __connect_project_id,
                      policy         : __policy,
                      targets        : { session_ids: [__session_id], exact_count: 1, overflow: false },
                      expected_socket: ws,
                    }).catch(() => null)
                  }
                  clearInterval(__ping_iv)
                  return
                }
                __connect_expiry = __row.expires_at
                if (__refresh_due) {
                  __next_session_refresh_at = __next_ws_session_refresh_at(__connect_expiry)
                }
                if (!notify_ping(__session_id, __connect_expiry, ws)) {
                  clearInterval(__ping_iv)
                  return
                }
                try { ws.ping() } catch { clearInterval(__ping_iv); return }

                const __meta     = (__row.metadata ?? null) as Record<string, unknown> | null
                const __kick_at  = typeof __meta?.kick_at === 'number' ? __meta.kick_at : null
                const __now_s    = Math.floor(Date.now() / 1000)

                void pump_session(__session_id).catch(() => {})
                if (__kick_at != null && __kick_at <= __now_s) {
                  if (!__row.project_id) {
                    clearInterval(__ping_iv)
                    try { ws.close(1013, 'policy_unavailable') } catch { /* drop */ }
                    return
                  }
                  const __title   = typeof __meta?.kick_title === 'string' ? __meta.kick_title : 'Session Expired'
                  const __desc    = typeof __meta?.kick_desc  === 'string' ? __meta.kick_desc  : 'Your session was ended by the script owner.'
                  const __policy  = {
                    decision: 'terminal' as const,
                    reason  : 'scheduled_shutdown' as const,
                    outcome : 'expired' as const,
                    payload : JSON.stringify({ t: __title, d: __desc }),
                  }
                  await active_session_terminal.dispatch_active_session_terminal({
                    project_id     : __row.project_id,
                    policy         : __policy,
                    targets        : { session_ids: [__session_id], exact_count: 1, overflow: false },
                    expected_socket: ws,
                  }).catch(() => null)
                  clearInterval(__ping_iv)
                }

              } catch { /* best-effort */ }
              finally { __tick_in_flight = false }

            })()

          }, __ws_tick_ms)

          })().catch((error) => {
            if (__failure_cleanup) __failure_cleanup()
            else unregister_socket(__session_id, ws)
            console.log(`[ - SERVER - ] WS policy setup failed for session=${__session_id}:`, (error as Error).message)
            try { ws.close(1013, 'policy_unavailable') } catch { /* drop */ }
          })
        }) } finally {
          ws_admission.release_ws_upgrade(__session_id)
        }

      } catch (e) {
        ws_admission.release_ws_upgrade(__session_id)
        console.log(`[ - SERVER - ] WS upgrade threw for session=${__session_id}:`, (e as Error).message)
        try { socket.destroy() } catch { /* drop */ }
      }
    })()

  })

  // - EADDRINUSE resilience: a prior process that exited ungracefully (npm tidak forward SIGTERM ke - \\
  // - tsx child → node reparented ke PID 1) can keep holding __port for a while. without a handler   - \\
  // - listen() emits an UNHANDLED 'error' → uncaughtException → pm2 crash-loops, and during that      - \\
  // - loop the WS keep-alive is down for EVERY active session → mass "Session Expired". the prestart  - \\
  // - free_port.sh kills the stale listener; this retry absorbs the brief release race so a transient - \\
  // - hold self-heals in-process instead of crashing.                                                 - \\
  const __LISTEN_MAX_RETRY = 8
  const __LISTEN_RETRY_MS  = 1500
  let   __listen_attempt   = 0

  const __start_listen = (): void => {

    __http.listen(__port, __bind_host, () => {
      __listen_attempt = 0
      console.log(`[ - SERVER - ] next + ws ready on http://${__bind_host}:${__port} (dev=${__dev})`)
      // - eager-init Redis at boot so we log connect status (or REDIS_URL-not-set) immediately.       - \\
      // - return value intentionally unused — lazy callers still pick up the same singleton later.     - \\
      // - safe to call: get_redis() never throws; null = degrade to PG fallback per nonce_store.       - \\
      get_redis()
      // - warn loudly if the session-cache Redis can be wiped wholesale (no AOF / no ceiling / bad      - \\
      // - eviction policy) — a mass purge stampedes PG and mass-kicks loaders. read-only + non-fatal.   - \\
      void assert_redis_session_safety().catch(() => {})
    })

  }

  __http.on('error', (err: NodeJS.ErrnoException) => {

    if (err.code === 'EADDRINUSE' && __listen_attempt < __LISTEN_MAX_RETRY) {
      __listen_attempt += 1
      console.log(`[ - SERVER - ] :${__port} busy (EADDRINUSE) — retry ${__listen_attempt}/${__LISTEN_MAX_RETRY} in ${__LISTEN_RETRY_MS}ms (stale process releasing port?)`)
      setTimeout(__start_listen, __LISTEN_RETRY_MS)
      return
    }
    console.error(`[ - SERVER - ] fatal http server error (${err.code ?? 'unknown'}): ${err.message}`)
    process.exit(1)

  })

  __start_listen()

  // - graceful shutdown: pm2 mengirim SIGTERM saat restart/reload. tanpa handler eksplisit, node     - \\
  // - di-kill mid-flight, socket WS nyangkut, dan OS bisa nahan __port ke proses berikutnya →         - \\
  // - EADDRINUSE crash-loop + orphan di :3001 (akar mass session-expiry). tutup WS + http listener    - \\
  // - biar port lepas segera; hard-exit fallback biar socket nyangkut nggak nahan restart selamanya.  - \\
  let __shutting_down = false

  const __graceful_shutdown = (__signal: string): void => {

    if (__shutting_down) return
    __shutting_down = true
    console.log(`[ - SERVER - ] ${__signal} received — closing WS + http (graceful)`)

    // - drop every live WS so its handleUpgrade socket doesn't keep the http server open. - \\
    try {
      for (const __client of __wss.clients) { try { __client.terminate() } catch { /* best-effort */ } }
      __wss.close()
    } catch { /* best-effort */ }

    __http.close(() => {
      console.log('[ - SERVER - ] http closed cleanly — exiting')
      process.exit(0)
    })

    // - fallback: keep-alive / half-open sockets can stall close() → force-exit so pm2 can rebind. - \\
    setTimeout(() => {
      console.log('[ - SERVER - ] graceful close timed out — forcing exit')
      process.exit(0)
    }, 1200).unref()

  }

  process.on('SIGTERM', () => __graceful_shutdown('SIGTERM'))
  process.on('SIGINT',  () => __graceful_shutdown('SIGINT'))

  // - script_outbound_messages cleanup: the table has no pg_cron job and the DAL purge helper was - \\
  // - previously never invoked. one timer per server process is enough (custom server is a single  - \\
  // - long-running node instance); the 15-min cadence is fast enough that expired/delivered rows    - \\
  // - never accumulate past a few thousand on a busy project, but slow enough to be cheap.           - \\
  // - the DAL handles its own errors and the index on expires_at makes the delete near-instant.      - \\
  const __OUTBOUND_PURGE_INTERVAL_MS = 15 * 60 * 1000
  setInterval(() => {
    void outbound.outbound_purge_old()
      .then(() => { /* silent on success — log only when something happens */ })
      .catch(err => console.log('[ - SERVER - ] outbound_purge_old failed:', (err as Error).message))
  }, __OUTBOUND_PURGE_INTERVAL_MS)
  // - first sweep on boot so a long-stopped server doesn't wait 15 min before reclaiming old rows. - \\
  void outbound.outbound_purge_old().catch(err => console.log('[ - SERVER - ] outbound_purge_old (boot) failed:', (err as Error).message))

  // - memory observability: pm2 monit nunjukin 436 restart loop dengan max_memory_restart=1500MB.  - \\
  // - periodic snapshot ke stdout (visible via `pm2 logs lua-aegis-web | grep MEMORY`) ngasih trend - \\
  // - data buat diagnose mana yang growing: V8 heap (heapUsed monotone) vs off-heap Buffer/native    - \\
  // - (external/arrayBuffers naik). 1-menit cadence murah (~5ms per call) + opt-out via env flag.    - \\
  if (process.env.MEMORY_SNAPSHOT_DISABLED !== '1') {
    const __MEM_SNAPSHOT_INTERVAL_MS = 60 * 1000
    setInterval(() => {
      const m = process.memoryUsage()
      const __mb = (n: number): string => (n / 1024 / 1024).toFixed(1)
      console.log(`[ - MEMORY - ] rss=${__mb(m.rss)}MB heapUsed=${__mb(m.heapUsed)}MB heapTotal=${__mb(m.heapTotal)}MB external=${__mb(m.external)}MB arrayBuffers=${__mb(m.arrayBuffers)}MB`)
    }, __MEM_SNAPSHOT_INTERVAL_MS)
  }

  // - operator System tab: 2s metric sampler → in-memory history ring + live WS push. separate from - \\
  // - the 60s stdout snapshot above (that stays for pm2-logs trend diagnosis). .unref() so it never   - \\
  // - holds the process open past shutdown.                                                            - \\
  const __SYS_SAMPLE_MS = 2000
  const __sys_sampler = setInterval(() => {
    try {
      const __sample = push_sample(ws_count())
      if (__system_sockets.size > 0) __broadcast_system(JSON.stringify({ type: 'metrics', sample: __sample }))
    } catch { /* best-effort — never crash the server over a metric */ }
  }, __SYS_SAMPLE_MS)
  if (typeof __sys_sampler.unref === 'function') __sys_sampler.unref()

  // - console flushing is setImmediate-driven (see __flush_console at module scope) — realtime, no - \\
  // - fixed-interval timer.                                                                          - \\

  // - on-demand heap dump via `kill -USR2 <pid>`. Node's standard mechanism — writes a              - \\
  // - .heapsnapshot file load-able di Chrome DevTools Memory tab. 2 snapshot diff (baseline +       - \\
  // - 5 min nanti) bakal langsung kasih object class yang growing.                                   - \\
  // - opt-out via env karena GC pause ~1-3 detik selama snapshot streaming.                          - \\
  if (process.env.HEAP_DUMP_DISABLED !== '1') {
    const v8        = await import('node:v8')
    const fs_module = await import('node:fs')
    process.on('SIGUSR2', () => {
      const __path = `/tmp/heap-${Date.now()}.heapsnapshot`
      try {
        const __stream = v8.getHeapSnapshot()
        const __write  = fs_module.createWriteStream(__path)
        __stream.pipe(__write)
        __write.on('finish', () => {
          console.log(`[ - HEAP_DUMP - ] written to ${__path}`)
        })
        __write.on('error', (err: Error) => {
          console.log(`[ - HEAP_DUMP - ] write failed: ${err.message}`)
        })
      } catch (err) {
        console.log(`[ - HEAP_DUMP - ] snapshot threw: ${(err as Error).message}`)
      }
    })
    console.log('[ - SERVER - ] SIGUSR2 → heap dump handler armed (kill -USR2 <pid>)')
  }

}

__boot().catch((err) => {
  console.error('[ - SERVER - ] boot failed:', err)
  process.exit(1)
})
