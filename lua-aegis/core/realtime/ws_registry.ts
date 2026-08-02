// - in-process WebSocket registry — one socket per session_id, shared between server.ts (which   - \\
// - upgrades incoming WS connections) and the API routes (which call notify after enqueueing). - \\
// - both run in the SAME Node process via the custom server.ts bootstrap, but Next.js bundles - \\
// - route.ts handlers separately so a plain `const __sockets = new Map(...)` would give the    - \\
// - server and the routes DIFFERENT map instances. stash it on globalThis to share it for real - \\
// - (also survives Next.js dev hot-reloads of this module).                                     - \\
// - nothing here is durable: messages still hit script_outbound_messages so heartbeat HTTP      - \\
// - fallback delivers them on executors that lack WebSocket support.                            - \\

import type { WebSocket }        from 'ws'
import { createHash,
         randomBytes,
         timingSafeEqual }       from 'node:crypto'
import * as outbound             from '@core/database/dal/outbound_messages'
import * as sessions_dal         from '@core/database/dal/sessions'
import { ak1_encrypt }           from '@core/crypto/ak1'
import { record_ws_event, record_ws_msg } from '@core/cache/exec_log'
import { derive_envelope_key, hmac_hex } from '@core/crypto/envelope'
import { req_secret }          from '@/lib/env'

// - per-session WS plus the ak1 user_key so outgoing frames can be encrypted on the same wire - \\
// - cipher the loader uses for /init and /start payloads. last_pong_at tracks the most recent  - \\
// - app-level pong from the loader (server pings every 25s, loader replies immediately with    - \\
// - an encrypted pong); used by is_app_alive to distinguish TCP-open from handler-healthy.      - \\
interface __terminal_ack {
  id           : string
  resolve      : (acknowledged: boolean) => void
  acknowledged : Promise<boolean>
}

interface __terminal_delivery {
  status                      : 'delivered' | 'send_failed'
  acknowledgement_id          : string
  acknowledged                : Promise<boolean>
  completion                  : Promise<shutdown_notification_status> | null
  conditional_token_cleanup   : Promise<boolean> | null
  unconditional_token_cleanup : Promise<boolean> | null
}

interface __live_socket {
  ws            : WebSocket
  key           : string
  env_key       : string
  ws_token_hash : Buffer | null
  last_pong_at  : number
  terminal_ack  : __terminal_ack | null
  terminal_delivery: __terminal_delivery | null
}

// - app-level liveness threshold. server pings every 25s and a healthy loader pongs back in     - \\
// - <100ms; a 60s window allows for one full ping cycle to be missed before treating the         - \\
// - session as application-stale. matches the loader's __ws_silence_threshold so both sides agree. - \\
const __APP_ALIVE_THRESHOLD_MS = 60_000
const __revocation_hold_ms      = 6 * 60 * 1000
const __terminal_ack_timeout_ms = 1_000

declare global {
  var __aegis_ws_sockets: Map<string, __live_socket> | undefined
  var __aegis_ws_token_revocations: Map<string, number> | undefined
}

// - per-module-instance fingerprint. when register_socket and pump_session log DIFFERENT ids, - \\
// - it proves two distinct module instances are running and globalThis sharing is the only fix. - \\
// - when they log the SAME id, the bug is elsewhere (timing race, wrong session_id, etc).        - \\
const __module_id = Math.random().toString(36).slice(2, 10)
console.log(`[ - WS_REGISTRY - ] module loaded id=${__module_id} globalThis_has_registry=${!!globalThis.__aegis_ws_sockets}`)

function __sockets(): Map<string, __live_socket> {
  if (!globalThis.__aegis_ws_sockets) {
    globalThis.__aegis_ws_sockets = new Map<string, __live_socket>()
    console.log(`[ - WS_REGISTRY - ] created globalThis registry from module id=${__module_id}`)
  }
  return globalThis.__aegis_ws_sockets
}

function __revocations(): Map<string, number> {

  if (!globalThis.__aegis_ws_token_revocations) globalThis.__aegis_ws_token_revocations = new Map<string, number>()
  return globalThis.__aegis_ws_token_revocations

}

function __mark_token_revocation(session_id: string): void {

  __revocations().set(session_id, Date.now() + __revocation_hold_ms)

}

/**
 * @description Returns whether one session is inside the in-process token-revocation barrier.
 * @param {string} session_id Exact session identity.
 * @returns {boolean}
 */
export function is_token_revocation_pending(session_id: string): boolean {

  const revocations = __revocations()
  const until       = revocations.get(session_id)
  if (until == null) return false
  if (until > Date.now()) return true
  revocations.delete(session_id)
  return false

}

/**
 * @description build the on-wire envelope: `{type,payload}` JSON → ak1-encrypted with the session's
 *   user_key. matches the loader's decrypt path.
 * @param {string} key
 * @param {'message' | 'kick' | 'ping' | 'ready'} type
 * @param {string} inner_payload
 * @returns {string}
 */
function __seal(key: string, env_key: string, type: 'message' | 'kick' | 'ping' | 'ready', inner_payload: string): string {
  const __frame: Record<string, string> = { type, payload: inner_payload }
  // - per-frame HMAC (2026-07-02) so a relay/MITM without BOOTSTRAP_SECRET can't forge a kick/message - \\
  // - frame (the ws_token only gates the CHANNEL). additive field → older loaders ignore `mac`, newer  - \\
  // - ones verify it. omitted when env_key is unavailable → loader falls back to legacy (no mac).       - \\
  if (env_key) __frame.mac = hmac_hex(env_key, `${type}|${inner_payload}`)
  return ak1_encrypt(JSON.stringify(__frame), key)
}

function __lease_payload(lease_until: number): string {

  return JSON.stringify({
    __lease_until   : lease_until,
    __lease_sequence: lease_until,
  })

}

/**
 * @description register a WebSocket as the live channel for this session_id.
 *   any prior socket for the same id is closed first (only one connection per session).
 * @param {string} session_id
 * @param {WebSocket} ws
 * @param {string} key - session user_key used to ak1-encrypt outgoing frames
 * @param {string} ws_token - authenticated upgrade token, retained only as a SHA-256 digest
 * @returns {boolean} True when the socket became the registered generation.
 */
export function register_socket(session_id: string, ws: WebSocket, key: string, ws_token: string): boolean {

  if (is_token_revocation_pending(session_id)) {
    try { ws.close(1013, 'session_revoking') } catch { /* drop */ }
    return false
  }

  const __map   = __sockets()
  const __prior = __map.get(session_id)
  if (__prior && __prior.ws !== ws) {
    try { __prior.ws.close(4000, 'replaced_by_new_connection') } catch { /* drop */ }
  }
  // - per-session envelope key for frame authentication (2026-07-02). derived exactly like the loader - \\
  // - (BOOTSTRAP_SECRET + session_id → 'session' dir), so each outbound frame carries an HMAC the      - \\
  // - loader verifies. guarded: any failure leaves env_key '' and __seal emits legacy (no-mac) frames. - \\
  let __env_key = ''
  try { __env_key = derive_envelope_key(req_secret('BOOTSTRAP_SECRET', 'lua-aegis-dev-bootstrap'), session_id, 'session') } catch { __env_key = '' }
  // - last_pong_at seeded with now: a freshly-connected session is considered alive immediately - \\
  // - so the first /actions call after upgrade doesn't have to wait for the first ping cycle.    - \\
  const __ws_token_hash = createHash('sha256').update(ws_token, 'utf8').digest()
  __map.set(session_id, {
    ws,
    key          : key,
    env_key      : __env_key,
    ws_token_hash: __ws_token_hash,
    last_pong_at : Date.now(),
    terminal_ack : null,
    terminal_delivery: null,
  })
  console.log(`[ - WS_REGISTRY - ] register session=${session_id} (total live=${__map.size}) module=${__module_id}`)
  return true

}

/**
 * @description remove a session from the registry only when the closing socket still owns the
 *   session slot. A replaced socket can emit its close event after the replacement was registered;
 *   deleting by session id alone would erase the new live connection.
 * @param {string} session_id
 * @param {WebSocket} ws - socket whose close/error event requested the removal
 * @returns {boolean} true when the matching live socket was removed
 */
export function unregister_socket(session_id: string, ws: WebSocket): boolean {

  const __map  = __sockets()
  const __live = __map.get(session_id)
  if (!__live || __live.ws !== ws) return false

  if (__map.delete(session_id)) {
    console.log(`[ - WS_REGISTRY - ] unregister session=${session_id} (total live=${__map.size})`)
    return true
  }
  return false

}

/**
 * @description has a live socket for this session? checks TCP-level openness only — for a stricter
 *   check that also verifies the loader's app-level handler is responding to pings, use is_app_alive.
 * @param {string} session_id
 * @returns {boolean}
 */
export function has_socket(session_id: string): boolean {

  const __live = __sockets().get(session_id)
  return !!__live && __live.ws.readyState === __live.ws.OPEN

}

/**
 * @description count live loader WebSockets at the TCP layer without checking application pongs.
 *   Used by the operator System tab and safe when the registry is empty.
 * @returns {number}
 */
export function ws_count(): number {

  return globalThis.__aegis_ws_sockets?.size ?? 0

}

/**
 * @description session_ids that currently hold a live WebSocket. used by the operator Redis tab to
 *   split active sessions into WS-heartbeat vs HTTP-heartbeat. null-safe when the registry is empty.
 * @returns {string[]}
 */
export function ws_session_ids(): string[] {

  return globalThis.__aegis_ws_sockets ? [...globalThis.__aegis_ws_sockets.keys()] : []

}

/**
 * @description record an application-level pong from the loader. called by server.ts inside the
 *   per-socket message handler whenever a decrypted envelope of `type:'pong'` arrives.
 * @param {string} session_id
 * @param {WebSocket} ws - socket that produced the pong
 */
export function update_last_pong(session_id: string, ws: WebSocket): void {

  const __live = __sockets().get(session_id)
  if (!__live || __live.ws !== ws) return
  __live.last_pong_at = Date.now()

}

/**
 * @description is the loader's application-layer handler responsive? returns true only when both
 *   the TCP socket is open AND a pong was received within __APP_ALIVE_THRESHOLD_MS. callers like
 *   /api/v3/.../actions use this to decide whether the WS path is reliable enough to attempt
 *   instant delivery, or whether to expect HTTP heartbeat fallback to deliver the message.
 * @param {string} session_id
 * @param {WebSocket} ws - socket whose timer is checking liveness
 * @returns {boolean}
 */
export function is_app_alive(session_id: string, ws?: WebSocket): boolean {

  const __live = __sockets().get(session_id)
  if (!__live || __live.ws.readyState !== __live.ws.OPEN) return false
  if (ws && __live.ws !== ws) return false
  return Date.now() - __live.last_pong_at <= __APP_ALIVE_THRESHOLD_MS

}

/**
 * @description verify that a candidate presents the token of the healthy authenticated owner.
 *   This supports a cheap duplicate fast path without exposing owner liveness to invalid tokens.
 * @param {string} session_id
 * @param {string} ws_token
 * @returns {boolean}
 */
export function is_authenticated_duplicate(session_id: string, ws_token: string): boolean {

  const __live = __sockets().get(session_id)
  if (!__live?.ws_token_hash || !is_app_alive(session_id)) return false
  const __candidate_hash = createHash('sha256').update(ws_token, 'utf8').digest()
  return timingSafeEqual(__live.ws_token_hash, __candidate_hash)

}

/**
 * @description synchronize a healthy owner's token digest after a persisted session-token rotation.
 * @param {string} session_id
 * @param {string} ws_token
 * @returns {boolean} true when an in-process owner was updated
 */
export function rotate_authenticated_token(session_id: string, ws_token: string): boolean {

  const __live = __sockets().get(session_id)
  if (!__live) return false
  __live.ws_token_hash = createHash('sha256').update(ws_token, 'utf8').digest()
  return true

}

/**
 * @description revoke the in-process duplicate fast-path token for a live session owner.
 * @param {string} session_id
 * @returns {boolean} true when an in-process owner was updated
 */
export function revoke_authenticated_token(session_id: string): boolean {

  const __live = __sockets().get(session_id)
  if (!__live) return false
  __live.ws_token_hash = null
  return true

}

export interface pump_session_dependencies {
  claim(session_id: string): Promise<outbound.outbound_message_claim | null>
  acknowledge(claim: outbound.outbound_message_claim, message_id: string): Promise<boolean>
  release(claim: outbound.outbound_message_claim, message_ids?: readonly string[]): Promise<void>
}

const __pump_dependencies: pump_session_dependencies = {
  claim      : outbound.outbound_claim_for_session,
  acknowledge: outbound.outbound_ack_claim,
  release    : outbound.outbound_release_claim,
}

/**
 * @description claim pending outbound messages for this session and push them via the live WebSocket
 *   if one exists. Each accepted frame is acknowledged durably; a vanished or throwing socket releases
 *   the remaining claim so the heartbeat transport can recover it without duplicate in-flight delivery.
 * @param {string} session_id
 * @returns {Promise<boolean>} true when delivered via WS, false when no live connection
 */
export async function pump_session(

  session_id  : string,
  dependencies: pump_session_dependencies = __pump_dependencies,

): Promise<boolean> {

  const __map  = __sockets()
  const __live = __map.get(session_id)
  if (!__live || __live.ws.readyState !== __live.ws.OPEN) {
    console.log(`[ - WS_REGISTRY - ] pump miss session=${session_id} (live=${__map.size}, ws_state=${__live?.ws.readyState ?? 'absent'}) module=${__module_id}`)
    return false
  }

  const claim = await dependencies.claim(session_id).catch(() => null)
  if (!claim || claim.messages.length === 0) return true

  console.log(`[ - WS_REGISTRY - ] pump session=${session_id} claimed=${claim.messages.length} module=${__module_id}`)
  const unacknowledged = new Set(claim.messages.map(message => message.id))
  let delivered        = true

  for (const message of claim.messages) {
    const current = __map.get(session_id)
    if (!current || current.ws.readyState !== current.ws.OPEN) {
      delivered = false
      break
    }
    try {
      current.ws.send(__seal(current.key, current.env_key, 'message', message.payload))
    } catch {
      delivered = false
      break
    }

    const acknowledged = await dependencies.acknowledge(claim, message.id).catch(() => false)
    if (!acknowledged) {
      delivered = false
      break
    }
    unacknowledged.delete(message.id)
    record_ws_msg({ direction: 'send', type: 'message', message: message.payload, session_id })
  }

  if (unacknowledged.size > 0) {
    await dependencies.release(claim, [...unacknowledged]).catch(() => {})
  }
  return delivered && unacknowledged.size === 0

}

/**
 * @description send an encrypted application-level ping. the loader's watchdog uses ANY incoming
 *   frame to reset its 60s liveness timer — sending one envelope every 25s keeps the loader from
 *   self-kicking on dev pauses or transient network silence. the loader treats `type:'ping'` as
 *   a no-op envelope (no toast, no kick) — only the OnMessage timestamp matters.
 * @param {string} session_id
 * @param {number} lease_until - authenticated server-side session expiry in Unix seconds
 * @param {WebSocket} ws - socket whose timer requested the ping
 * @returns {boolean} true when sent on a live socket
 */
export function notify_ping(session_id: string, lease_until: number, ws?: WebSocket): boolean {

  const __live = __sockets().get(session_id)
  if (!__live || __live.ws.readyState !== __live.ws.OPEN) return false
  if (ws && __live.ws !== ws) return false
  try { __live.ws.send(__seal(__live.key, __live.env_key, 'ping', __lease_payload(lease_until))) } catch { return false }
  return true

}

/**
 * @description send the authenticated readiness frame that proves the current socket can decrypt
 *   and dispatch server messages before the loader allows it to suppress HTTP heartbeat fallback.
 * @param {string} session_id
 * @param {number} lease_until - authenticated server-side session expiry in Unix seconds
 * @param {WebSocket} ws - exact socket that owns the registry slot
 * @returns {boolean} true when the frame was sent on the current live socket
 */
export function notify_ready(session_id: string, lease_until: number, ws: WebSocket): boolean {

  const __live = __sockets().get(session_id)
  if (!__live || __live.ws !== ws || __live.ws.readyState !== __live.ws.OPEN) return false
  try { __live.ws.send(__seal(__live.key, __live.env_key, 'ready', __lease_payload(lease_until))) } catch { return false }
  return true

}

// - extract the kick-card title from a `{t,d}` JSON payload for the WS event-log detail. - \\
function __kick_title(payload: string): string {

  try { const __o = JSON.parse(payload) as { t?: unknown }; return typeof __o?.t === 'string' ? __o.t : '' } catch { return '' }

}

function __terminal_wire_payload(payload: string, acknowledgement_id: string): string {

  try {
    const decoded = JSON.parse(payload) as unknown
    if (decoded && typeof decoded === 'object' && !Array.isArray(decoded)) {
      return JSON.stringify({ ...decoded, a: acknowledgement_id })
    }
  } catch { /* use bounded fallback */ }
  return JSON.stringify({
    t: 'Session Expired',
    d: 'Your session has ended.',
    a: acknowledgement_id,
  })

}

type acknowledged_shutdown = {
  status         : shutdown_notification_status
  token_hash_hex : string | null
  live           : __live_socket | null
  terminal       : __terminal_delivery | null
}

function __begin_acknowledged_shutdown(

  session_id      : string,
  payload         : string,
  expected_socket?: WebSocket,
  mark_revocation : boolean = true,

): acknowledged_shutdown {

  const map  = __sockets()
  const live = map.get(session_id)
  if (expected_socket && (!live || live.ws !== expected_socket || live.ws.readyState !== live.ws.OPEN)) {
    return {
      status            : 'stale',
      token_hash_hex    : null,
      live              : null,
      terminal          : null,
    }
  }
  if (!live || live.ws.readyState !== live.ws.OPEN) {
    return {
      status            : 'missing',
      token_hash_hex    : null,
      live              : null,
      terminal          : null,
    }
  }

  if (mark_revocation) __mark_token_revocation(session_id)
  const existing = live.terminal_delivery
  if (existing) {
    return {
      status            : existing.status,
      token_hash_hex    : null,
      live,
      terminal          : existing,
    }
  }

  const token_hash_hex     = live.ws_token_hash?.toString('hex') ?? null
  const acknowledgement_id = randomBytes(12).toString('hex')
  let resolve_acknowledgement: (acknowledged: boolean) => void = () => {}
  const acknowledged = new Promise<boolean>(resolve => {
    resolve_acknowledgement = resolve
  })
  const terminal: __terminal_delivery = {
    status: 'delivered',
    acknowledgement_id,
    acknowledged,
    completion                 : null,
    conditional_token_cleanup  : null,
    unconditional_token_cleanup: null,
  }
  live.ws_token_hash = null
  live.terminal_ack  = { id: acknowledgement_id, resolve: resolve_acknowledgement, acknowledged }
  live.terminal_delivery = terminal

  try {
    live.ws.send(__seal(
      live.key,
      live.env_key,
      'kick',
      __terminal_wire_payload(payload, acknowledgement_id),
    ))
  } catch {
    terminal.status    = 'send_failed'
    live.terminal_ack = null
    resolve_acknowledgement(false)
    return {
      status            : terminal.status,
      token_hash_hex,
      live,
      terminal,
    }
  }

  return {
    status            : terminal.status,
    token_hash_hex,
    live,
    terminal,
  }

}

async function __finish_acknowledged_shutdown(

  session_id: string,
  payload   : string,
  reason    : string,
  delivery  : acknowledged_shutdown,

): Promise<shutdown_notification_status> {

  const terminal = delivery.terminal
  const live     = delivery.live
  if (!terminal || !live) return delivery.status
  if (terminal.completion) return terminal.completion

  const completion = (async (): Promise<shutdown_notification_status> => {
    if (terminal.status === 'send_failed') {
      try { live.ws.close(1013, 'terminal_delivery_retry') } catch { /* drop */ }
      if (__sockets().get(session_id)?.ws === live.ws) __sockets().delete(session_id)
      return 'send_failed'
    }

    let timeout: NodeJS.Timeout | null = null
    const acknowledged = await Promise.race([
      terminal.acknowledged,
      new Promise<boolean>(resolve => {
        timeout = setTimeout(() => resolve(false), __terminal_ack_timeout_ms)
      }),
    ])
    if (timeout) clearTimeout(timeout)

    if (live.terminal_ack?.id === terminal.acknowledgement_id) {
      live.terminal_ack = null
    }
    try {
      if (acknowledged) live.ws.close(4001, 'session_terminated')
      else              live.ws.close(1013, 'terminal_delivery_retry')
    } catch { /* drop */ }
    if (__sockets().get(session_id)?.ws === live.ws) __sockets().delete(session_id)

    if (!acknowledged) return 'send_failed'
    record_ws_event({ event: 'kick', reason, session_id, detail: __kick_title(payload) })
    record_ws_msg({ direction: 'send', type: 'kick', message: payload, session_id })
    return 'delivered'
  })()

  terminal.completion = completion
  return completion

}

/**
 * @description Confirms terminal-frame receipt only for the exact registered socket generation.
 * @param {string} session_id Exact session identity.
 * @param {string} acknowledgement_id Unpredictable identifier embedded in the authenticated kick payload.
 * @param {WebSocket} expected_socket Exact socket that returned the acknowledgement.
 * @returns {boolean} True when one pending terminal delivery was acknowledged.
 */
export function acknowledge_terminal_delivery(

  session_id        : string,
  acknowledgement_id: string,
  expected_socket   : WebSocket,

): boolean {

  const live = __sockets().get(session_id)
  if (!live
      || live.ws !== expected_socket
      || live.terminal_ack?.id !== acknowledgement_id) return false
  const resolve_acknowledgement = live.terminal_ack.resolve
  live.terminal_ack              = null
  resolve_acknowledgement(true)
  return true

}

export type shutdown_notification_status = 'delivered' | 'missing' | 'send_failed' | 'stale'

export interface shutdown_notification_result {
  status       : shutdown_notification_status
  token_cleared: boolean
}

export interface shutdown_notification_dependencies {
  clear_conditional(session_id: string, token_hash_hex: string): Promise<boolean>
  clear_unconditional(session_id: string): Promise<boolean>
}

const __shutdown_dependencies: shutdown_notification_dependencies = {
  clear_conditional: sessions_dal.session_clear_ws_token,
  clear_unconditional: session_id => sessions_dal.session_clear_ws_token(session_id),
}

function __start_conditional_token_cleanup(

  session_id  : string,
  delivery    : acknowledged_shutdown,
  dependencies: shutdown_notification_dependencies,

): Promise<boolean> {

  const terminal = delivery.terminal
  if (!terminal) return Promise.resolve(false)
  if (terminal.unconditional_token_cleanup) return terminal.unconditional_token_cleanup
  if (terminal.conditional_token_cleanup) return terminal.conditional_token_cleanup
  if (delivery.token_hash_hex == null) return Promise.resolve(false)

  const cleanup = dependencies.clear_conditional(session_id, delivery.token_hash_hex).catch(() => false)
  terminal.conditional_token_cleanup = cleanup
  return cleanup

}

function __start_unconditional_token_cleanup(

  session_id  : string,
  delivery    : acknowledged_shutdown,
  dependencies: shutdown_notification_dependencies,

): Promise<boolean> {

  const terminal = delivery.terminal
  if (!terminal) return dependencies.clear_unconditional(session_id).catch(() => false)
  if (terminal.unconditional_token_cleanup) return terminal.unconditional_token_cleanup

  const cleanup = dependencies.clear_unconditional(session_id).catch(() => false)
  terminal.unconditional_token_cleanup = cleanup
  return cleanup

}

/**
 * @description Terminates one exact socket generation without touching a replacement generation.
 * @param {string} session_id Exact session identity.
 * @param {string} payload Authoritative terminal payload.
 * @param {string} reason Sanitized internal terminal reason.
 * @param {WebSocket} expected_socket Exact callback owner for generation-safe delivery.
 * @param {shutdown_notification_dependencies} dependencies Injectable token cleanup for isolated tests.
 * @returns {Promise<shutdown_notification_result>} Delivery and conditional token-cleanup result.
 */
export async function notify_generation_shutdown(

  session_id     : string,
  payload        : string,
  reason         : string,
  expected_socket: WebSocket,
  dependencies   : shutdown_notification_dependencies = __shutdown_dependencies,

): Promise<shutdown_notification_result> {

  const delivery = __begin_acknowledged_shutdown(session_id, payload, expected_socket)
  if (delivery.status === 'stale') return { status: 'stale', token_cleared: false }

  const token_cleanup = __start_conditional_token_cleanup(session_id, delivery, dependencies)
  const status        = await __finish_acknowledged_shutdown(session_id, payload, reason, delivery)
  const token_cleared = await token_cleanup
  return { status, token_cleared }

}

/**
 * @description Terminates the current session socket, revokes every token generation, and drains its queue.
 * @param {string} session_id Exact session identity.
 * @param {string} payload Authoritative terminal payload.
 * @param {string} reason Sanitized internal terminal reason.
 * @param {shutdown_notification_dependencies} dependencies Injectable token cleanup for isolated tests.
 * @returns {Promise<shutdown_notification_result>} Delivery and unconditional token-cleanup result.
 */
export async function notify_session_shutdown(

  session_id: string,
  payload   : string,
  reason    : string = 'owner_shutdown',
  dependencies: shutdown_notification_dependencies = __shutdown_dependencies,

): Promise<shutdown_notification_result> {

  __mark_token_revocation(session_id)
  const delivery      = __begin_acknowledged_shutdown(session_id, payload, undefined, false)
  const token_cleanup = __start_unconditional_token_cleanup(session_id, delivery, dependencies)
  const status        = await __finish_acknowledged_shutdown(session_id, payload, reason, delivery)
  const token_cleared = await token_cleanup

  if (status === 'missing' || status === 'send_failed') {
    console.log(`[ - WS_REGISTRY - ] kick miss session=${session_id} (live=${__sockets().size})`)
    record_ws_event({ event: 'kick', reason, session_id, detail: __kick_title(payload) })
    return { status, token_cleared }
  }

  // - The explicit terminal payload was already sent; drain older messages only after delivery. - \\
  const __msgs = await outbound.outbound_drain_for_session(session_id).catch(() => [] as string[])

  console.log(`[ - WS_REGISTRY - ] kick session=${session_id} drained=${__msgs.length}`)
  return { status, token_cleared }

}

/**
 * @description Preserves the legacy boolean shutdown contract for existing session-wide callers.
 * @param {string} session_id Exact session identity.
 * @param {string} payload Authoritative terminal payload.
 * @param {string} reason Sanitized internal terminal reason.
 * @returns {Promise<boolean>} True when a live socket received the terminal frame.
 */
export async function notify_shutdown(

  session_id: string,
  payload   : string,
  reason    : string = 'owner_shutdown',

): Promise<boolean> {

  const result = await notify_session_shutdown(session_id, payload, reason)
  return result.status === 'delivered'

}
