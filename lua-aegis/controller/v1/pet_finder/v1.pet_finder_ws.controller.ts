import { __auth_uuid_re }            from '@/lib/constants'
import { pf_rate_ok,
         pf_place_for_job,
         pf_query,
         pf_sync_upsert,
         pf_record_hashes,
         pf_attr_hash }              from '@core/cache/pet_finder_store'
import {
  pf_ws_subscribe,
  pf_ws_unsubscribe,
  pf_ws_send,
  pf_ws_touch_pong,
  pf_publish_sync_event,
  type pf_ws_conn,
}                                    from '@core/realtime/pet_finder_hub'
import { pf_open, pf_seal }          from './_pf_envelope'
import { pf_sanitize_sync,
         pf_clean_terms, pf_clamp_int,
         __pf_max_name_len, __pf_max_tier_len,
         __pf_max_results, __pf_max_age_s,
         __pf_default_max, __pf_default_age_s } from './_pf_sanitize'
import type { pf_ws_inbound_frame,
              pet_server_result }    from './v1.pet_finder.models'

// - per-connection frame dispatcher for the Pet Finder WebSocket (super-realtime transport). server.ts - \\
// - accepts the upgrade (after a key-format + validity gate), then hands every inbound frame here. each - \\
// - frame is sealed EXACTLY like the HTTP `d` param (AK1 + signed envelope, single-use nonce in scope   - \\
// - 'pf_ws') so the socket inherits the HTTP path's tamper-evidence + replay defense. the inner body    - \\
// - carries a `t` discriminator so one socket multiplexes sync + live-find + heartbeat.                  - \\
// -                                                                                                       - \\
// - rate limits share the HTTP buckets per key (sync→'sync'/'sync_job', find→'get') so a client can't    - \\
// - exceed its budget by splitting traffic across transports. a coarse per-key frame cap sheds floods    - \\
// - of any type before crypto.                                                                            - \\

const __frame_window_s = 10
const __frame_max      = 200                             // - 200 frames / 10s per key (coarse flood shield) - \\
const __rate_window_s  = 20
const __rate_max       = 60                              // - mirrors the HTTP sync/get caps                  - \\

/**
 * @description build a body-sealer bound to one caller's script_key — the connection's outgoing
 *   encryptor. mirrors the HTTP response sealing so the hub's aegis_open decodes pushes identically.
 * @param {string} k - caller script_key
 * @returns {(body: unknown) => string}
 */
export function pf_ws_sealer(k: string): (body: unknown) => string {

  return (body: unknown) => pf_seal(body, k)

}

/**
 * @description open + dispatch one inbound WS frame. opens the sealed envelope (scope 'pf_ws'), counts
 *   it as liveness, applies the coarse per-key flood cap, then routes on the `t` discriminator. never
 *   throws — a malformed / replayed / over-limit frame is silently dropped (the socket stays up).
 * @param {pf_ws_conn} conn - the live connection state
 * @param {string}     k    - caller script_key (from the upgrade query)
 * @param {string}     raw  - the AK1 wire string the client sent
 * @returns {Promise<void>}
 */
export async function handle_pf_ws_frame(conn: pf_ws_conn, k: string, raw: string): Promise<void> {

  const __opened = await pf_open<pf_ws_inbound_frame>(raw, k, 'pf_ws')
  if (!__opened.ok) return

  const __frame = __opened.body
  if (!__frame || typeof __frame.t !== 'string') return

  // - any decodable frame proves the client's handler chain is alive — reset the liveness clock. - \\
  pf_ws_touch_pong(conn)

  // - coarse per-key flood cap before any type-specific work. - \\
  if (!(await pf_rate_ok('ws_frame', k.slice(0, 16), __frame_window_s, __frame_max))) return

  switch (__frame.t) {

    case 'ping':
      pf_ws_send(conn, { t: 'pong' })
      return

    case 'pong':
      // - reply to our own server ping; liveness already touched above. - \\
      return

    case 'hello':
      pf_ws_send(conn, { t: 'ready' })
      return

    case 'sync':
      await __handle_sync(conn, k, __frame)
      return

    case 'subscribe':
      await __handle_find(conn, k, __frame, true)
      return

    case 'query':
      await __handle_find(conn, k, __frame, false)
      return

    case 'unsubscribe':
      pf_ws_unsubscribe(conn)
      return

    default:
      return

  }

}

/**
 * @description report this server's snapshot over the socket: rate-limit (shared HTTP buckets),
 *   sanitize, upsert into Redis, publish the fanout event so live subscribers get pushed, then ack.
 * @param {pf_ws_conn} conn
 * @param {string}     k
 * @param {pf_ws_inbound_frame} frame
 * @returns {Promise<void>}
 */
async function __handle_sync(conn: pf_ws_conn, k: string, frame: pf_ws_inbound_frame): Promise<void> {

  if (!(await pf_rate_ok('sync', k.slice(0, 16), __rate_window_s, __rate_max))) {
    pf_ws_send(conn, { t: 'ack', ok: false })
    return
  }

  const __record = pf_sanitize_sync(frame)
  if (!__record) {
    pf_ws_send(conn, { t: 'ack', ok: false })
    return
  }

  if (!(await pf_rate_ok('sync_job', __record.job_id, __rate_window_s, __rate_max))) {
    pf_ws_send(conn, { t: 'ack', ok: false })
    return
  }

  const __ok = await pf_sync_upsert(__record)
  if (__ok) {
    const { name_hashes, tier_hashes } = pf_record_hashes(__record)
    pf_publish_sync_event({ place_id: __record.place_id, job_id: __record.job_id, name_hashes, tier_hashes })
  }
  pf_ws_send(conn, { t: 'ack', ok: __ok })

}

/**
 * @description find servers in the caller's game holding a target pet. shared by `subscribe` (also
 *   registers a live push subscription so future matches stream in) and `query` (one-shot). both reply
 *   with an immediate `result` snapshot tagged by the request's rid. an empty target or an unscoped
 *   caller (never synced) returns an empty snapshot — with need_sync so the hub knows to sync first.
 * @param {pf_ws_conn} conn
 * @param {string}     k
 * @param {pf_ws_inbound_frame} frame
 * @param {boolean}    subscribe - register a live subscription as well as the one-shot snapshot
 * @returns {Promise<void>}
 */
async function __handle_find(conn: pf_ws_conn, k: string, frame: pf_ws_inbound_frame, subscribe: boolean): Promise<void> {

  // - rid is required so the client can correlate this reply with the pending call (and fall back to - \\
  // - HTTP if it times out). frames missing a string rid are dropped.                                 - \\
  const __rid = ('rid' in frame && typeof frame.rid === 'string') ? frame.rid : ''
  if (!__rid) return

  if (!(await pf_rate_ok('get', k.slice(0, 16), __rate_window_s, __rate_max))) {
    pf_ws_send(conn, { t: 'result', rid: __rid, servers: [] as pet_server_result[] })
    return
  }

  const __names = pf_clean_terms('names' in frame ? frame.names : undefined, __pf_max_name_len)
  const __tiers = pf_clean_terms('tiers' in frame ? frame.tiers : undefined, __pf_max_tier_len)
  if (__names.length === 0 && __tiers.length === 0) {
    pf_ws_send(conn, { t: 'result', rid: __rid, servers: [] as pet_server_result[] })
    return
  }

  const __exclude = ('exclude_job' in frame && typeof frame.exclude_job === 'string') ? frame.exclude_job : ''
  if (!__auth_uuid_re.test(__exclude)) {
    pf_ws_send(conn, { t: 'result', rid: __rid, servers: [] as pet_server_result[] })
    return
  }

  const __place = await pf_place_for_job(__exclude)
  if (__place === null) {
    // - caller hasn't synced yet → no place to scope to. tell the hub to sync first + retry. - \\
    pf_ws_send(conn, { t: 'result', rid: __rid, servers: [] as pet_server_result[], need_sync: true })
    return
  }

  const __max     = pf_clamp_int('max'     in frame ? frame.max     : undefined, 1, __pf_max_results, __pf_default_max)
  const __max_age = pf_clamp_int('max_age' in frame ? frame.max_age : undefined, 1, __pf_max_age_s,   __pf_default_age_s)

  // - register the live subscription FIRST so a match that lands between the snapshot query and the - \\
  // - reply isn't missed (the push just arrives right after the snapshot — the hub upserts by job).  - \\
  if (subscribe) {
    pf_ws_subscribe(conn, {
      place_id   : __place,
      exclude_job: __exclude,
      name_hashes: __names.map(pf_attr_hash),
      tier_hashes: __tiers.map(pf_attr_hash),
    })
  }

  const __servers = await pf_query({
    place_id   : __place,
    names      : __names,
    tiers      : __tiers,
    exclude_job: __exclude,
    max_age_s  : __max_age,
    max        : __max,
  })

  pf_ws_send(conn, { t: 'result', rid: __rid, servers: __servers })

}
