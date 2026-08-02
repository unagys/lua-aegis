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
interface __live_socket {
  ws            : WebSocket
  key           : string
  env_key       : string
  ws_token_hash : Buffer | null
  last_pong_at  : number
}

// - app-level liveness threshold. server pings every 25s and a healthy loader pongs back in     - \\
// - <100ms; a 60s window allows for one full ping cycle to be missed before treating the         - \\
// - session as application-stale. matches the loader's __ws_silence_threshold so both sides agree. - \\
const __APP_ALIVE_THRESHOLD_MS = 60_000

declare global {
  // eslint-disable-next-line no-var
  var __aegis_ws_sockets: Map<string, __live_socket> | undefined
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

/**
 * @description build the on-wire envelope: `{type,payload}` JSON → ak1-encrypted with the session's
 *   user_key. matches the loader's decrypt path.
 * @param {string} key
 * @param {'message' | 'kick'} type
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
 */
export function register_socket(session_id: string, ws: WebSocket, key: string, ws_token: string): void {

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
  __map.set(session_id, { ws, key, env_key: __env_key, ws_token_hash: __ws_token_hash, last_pong_at: Date.now() })
  console.log(`[ - WS_REGISTRY - ] register session=${session_id} (total live=${__map.size}) module=${__module_id}`)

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

/**
 * @description drain any pending outbound messages for this session and push them via the live
 *   WebSocket if one exists. called by /api/v3/.../actions immediately after enqueue so connected
 *   sessions see the message in <50ms instead of waiting for the next heartbeat tick.
 *   atomic drain prevents the heartbeat from also delivering the same message.
 * @param {string} session_id
 * @returns {Promise<boolean>} true when delivered via WS, false when no live connection
 */
export async function pump_session(session_id: string): Promise<boolean> {

  const __map  = __sockets()
  const __live = __map.get(session_id)
  if (!__live || __live.ws.readyState !== __live.ws.OPEN) {
    console.log(`[ - WS_REGISTRY - ] pump miss session=${session_id} (live=${__map.size}, ws_state=${__live?.ws.readyState ?? 'absent'}) module=${__module_id}`)
    return false
  }

  const __msgs = await outbound.outbound_drain_for_session(session_id).catch(() => [] as string[])
  console.log(`[ - WS_REGISTRY - ] pump session=${session_id} drained=${__msgs.length} module=${__module_id}`)
  for (const __payload of __msgs) {
    try { __live.ws.send(__seal(__live.key, __live.env_key, 'message', __payload)) } catch { /* drop */ }
    record_ws_msg({ direction: 'send', type: 'message', message: __payload, session_id })
  }
  return true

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

/**
 * @description push final shutdown notification + close the socket with a "kick" code.
 *   the loader's OnClose handler treats code 4001 as "shutdown by owner" and calls security.kick
 *   immediately — no need to wait for the next heartbeat 401.
 * @param {string} session_id
 * @param {string} fallback_payload - JSON string sent if no message was queued
 * @returns {Promise<boolean>} true when a live socket existed and was closed
 */
export async function notify_shutdown(

  session_id      : string,
  fallback_payload: string,
  reason          : string = 'owner_shutdown',

): Promise<boolean> {

  const __map  = __sockets()
  const __live = __map.get(session_id)

  // - L-1 fix: revoke ws_token regardless of whether a live socket exists. previously a kick that  - \\
  // - missed the live socket (registry cleared / multi-process) left metadata.ws_token intact —    - \\
  // - meaning a leaked token could reconnect after the kick. fire this BEFORE any early return so   - \\
  // - every notify_shutdown invocation revokes the token. errors swallowed: never let the cleanup   - \\
  // - block the actual kick.                                                                         - \\
  void sessions_dal.session_clear_ws_token(session_id).catch(() => {})

  if (!__live || __live.ws.readyState !== __live.ws.OPEN) {
    console.log(`[ - WS_REGISTRY - ] kick miss session=${session_id} (live=${__map.size})`)
    record_ws_event({ event: 'kick', reason, session_id, detail: __kick_title(fallback_payload) })
    return false
  }

  // - drain whatever the dashboard just enqueued; falls back to a default kick payload - \\
  const __msgs   = await outbound.outbound_drain_for_session(session_id).catch(() => [] as string[])
  const __chosen = __msgs[0] ?? fallback_payload

  console.log(`[ - WS_REGISTRY - ] kick session=${session_id} drained=${__msgs.length}`)
  record_ws_event({ event: 'kick', reason, session_id, detail: __kick_title(__chosen) })
  record_ws_msg({ direction: 'send', type: 'kick', message: __chosen, session_id })
  try { __live.ws.send(__seal(__live.key, __live.env_key, 'kick', __chosen)) } catch { /* drop */ }
  try { __live.ws.close(4001, 'session_terminated') }         catch { /* drop */ }

  __map.delete(session_id)
  return true

}
