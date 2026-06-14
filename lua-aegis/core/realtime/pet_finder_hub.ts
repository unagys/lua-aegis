import type { Redis }                 from 'ioredis'
import type { WebSocket as WS }        from 'ws'
import { get_redis }                   from '@core/cache/redis'
import { pf_record_for_job }           from '@core/cache/pet_finder_store'
import type { pf_rt_sync_event }       from '@/controller/v1/pet_finder/v1.pet_finder.models'

// - Pet Finder realtime hub — the live-push half of the WebSocket transport. holds every connected   - \\
// - hub socket that has SUBSCRIBED to a target, indexed by place_id, and fans a sync event out to     - \\
// - the matching subscribers in <1ms. cross-node: every sync (HTTP or WS, on ANY app node) publishes  - \\
// - a small event on the `pf:rt` Redis channel; one dedicated subscriber per process receives EVERY   - \\
// - event (its own + other nodes') and pushes a `match` frame to the local subscribers it matches.    - \\
// -                                                                                                     - \\
// - the registry only ever lives in the custom-server (server.ts) module graph — that's the only place  - \\
// - WS connections are accepted. the HTTP sync route (a separate Next bundle) only calls the STATELESS   - \\
// - pf_publish_sync_event(), so it never needs the registry. Redis-only: no Redis → no pet finder, so    - \\
// - the whole hub is a no-op (matches the store's egress-guard contract).                                 - \\

export const __PF_RT_CHANNEL = 'pf:rt'

// - one connected, possibly-subscribed hub socket. `seal` is bound to the connection's script_key by  - \\
// - the controller at register time so the hub can encrypt pushes without knowing the pepper/keys.     - \\
export interface pf_ws_conn {
  id          : string
  ws          : WS
  seal        : (body: unknown) => string
  place_id    : number | null
  exclude_job : string | null
  name_hashes : Set<string>
  tier_hashes : Set<string>
  subscribed  : boolean
  last_push   : Map<string, number>
  last_pong_at: number
}

// - bounds. connection cap is a backstop against a socket flood; per-conn push throttle stops a server - \\
// - that re-syncs on every pet spawn from spamming one subscriber; the throttle map is itself capped.  - \\
const __MAX_CONNS          = 50_000
const __PUSH_THROTTLE_MS   = 2_000
const __PUSH_MAP_CAP       = 256
const __APP_ALIVE_THRESHOLD_MS = 60_000

// - stash on globalThis so a Next dev hot-reload of this module doesn't orphan live connections, and   - \\
// - so the boot subscriber + the WS controller always see the same registry instance.                  - \\
declare global {
  // eslint-disable-next-line no-var
  var __aegis_pf_conns   : Map<string, pf_ws_conn> | undefined
  // eslint-disable-next-line no-var
  var __aegis_pf_byplace : Map<number, Set<string>> | undefined
}

function __conns(): Map<string, pf_ws_conn> {
  if (!globalThis.__aegis_pf_conns) globalThis.__aegis_pf_conns = new Map<string, pf_ws_conn>()
  return globalThis.__aegis_pf_conns
}

function __by_place(): Map<number, Set<string>> {
  if (!globalThis.__aegis_pf_byplace) globalThis.__aegis_pf_byplace = new Map<number, Set<string>>()
  return globalThis.__aegis_pf_byplace
}

/**
 * @description register a freshly-accepted Pet Finder WS connection. returns the connection state
 *   (no subscription yet), or null when the connection cap is hit (caller closes the socket).
 * @param {string}   id   - random connection id
 * @param {WS}       ws   - the upgraded socket
 * @param {(body: unknown) => string} seal - k-bound sealer (pf_seal bound to this caller's key)
 * @returns {pf_ws_conn | null}
 */
export function pf_ws_register(id: string, ws: WS, seal: (body: unknown) => string): pf_ws_conn | null {

  const __map = __conns()
  if (__map.size >= __MAX_CONNS) return null

  const __conn: pf_ws_conn = {
    id,
    ws,
    seal,
    place_id    : null,
    exclude_job : null,
    name_hashes : new Set<string>(),
    tier_hashes : new Set<string>(),
    subscribed  : false,
    last_push   : new Map<string, number>(),
    last_pong_at: Date.now(),
  }
  __map.set(id, __conn)
  return __conn

}

/**
 * @description drop a connection from the registry + its place index. idempotent.
 * @param {string} id
 * @returns {void}
 */
export function pf_ws_unregister(id: string): void {

  const __conn = __conns().get(id)
  if (!__conn) return
  __unindex(__conn)
  __conns().delete(id)

}

// - remove a connection from the place index it currently sits in (if any). - \\
function __unindex(conn: pf_ws_conn): void {

  if (conn.place_id === null) return
  const __set = __by_place().get(conn.place_id)
  if (!__set) return
  __set.delete(conn.id)
  if (__set.size === 0) __by_place().delete(conn.place_id)

}

export interface pf_ws_subscription {
  place_id    : number
  exclude_job : string | null
  name_hashes : string[]
  tier_hashes : string[]
}

/**
 * @description (re)point a connection's live subscription. moves it between place buckets when the
 *   caller teleports to a different game, and replaces its target hashes. throttle history is cleared
 *   so the new target's first matches push immediately.
 * @param {pf_ws_conn}        conn
 * @param {pf_ws_subscription} sub
 * @returns {void}
 */
export function pf_ws_subscribe(conn: pf_ws_conn, sub: pf_ws_subscription): void {

  __unindex(conn)

  conn.place_id    = sub.place_id
  conn.exclude_job = sub.exclude_job
  conn.name_hashes = new Set(sub.name_hashes)
  conn.tier_hashes = new Set(sub.tier_hashes)
  conn.subscribed  = true
  conn.last_push.clear()

  let __set = __by_place().get(sub.place_id)
  if (!__set) { __set = new Set<string>(); __by_place().set(sub.place_id, __set) }
  __set.add(conn.id)

}

/**
 * @description tear down a connection's live subscription without dropping the socket. it stays
 *   registered (can still sync / re-subscribe) but stops receiving pushes.
 * @param {pf_ws_conn} conn
 * @returns {void}
 */
export function pf_ws_unsubscribe(conn: pf_ws_conn): void {

  __unindex(conn)
  conn.place_id   = null
  conn.subscribed = false
  conn.name_hashes.clear()
  conn.tier_hashes.clear()
  conn.last_push.clear()

}

/**
 * @description seal `body` for this connection + send it on the live socket. swallows send errors
 *   (dead socket) — the close handler unregisters. no-op when the socket isn't OPEN.
 * @param {pf_ws_conn} conn
 * @param {unknown}    body - inner frame body (must carry a `t` discriminator)
 * @returns {boolean} true when handed to the socket
 */
export function pf_ws_send(conn: pf_ws_conn, body: unknown): boolean {

  if (conn.ws.readyState !== conn.ws.OPEN) return false
  try { conn.ws.send(conn.seal(body)); return true }
  catch { return false }

}

/**
 * @description record an application-level pong so the server.ts liveness tick can tell a TCP-open
 *   socket from one whose handler has gone silent.
 * @param {pf_ws_conn} conn
 * @returns {void}
 */
export function pf_ws_touch_pong(conn: pf_ws_conn): void {

  conn.last_pong_at = Date.now()

}

/**
 * @description has this connection ponged within the liveness window? server.ts terminates the
 *   zombie socket when this goes false (no pong for ~2 ping cycles).
 * @param {pf_ws_conn} conn
 * @returns {boolean}
 */
export function pf_ws_is_alive(conn: pf_ws_conn): boolean {

  if (conn.ws.readyState !== conn.ws.OPEN) return false
  return Date.now() - conn.last_pong_at <= __APP_ALIVE_THRESHOLD_MS

}

/**
 * @description live Pet Finder WS connection count — for the operator System tab / diagnostics.
 * @returns {number}
 */
export function pf_ws_count(): number {

  return globalThis.__aegis_pf_conns?.size ?? 0

}

/**
 * @description publish a sync event onto the cross-node fanout channel. STATELESS — safe to call from
 *   the HTTP sync route bundle too. no-op without Redis. never throws.
 * @param {pf_rt_sync_event} evt
 * @returns {void}
 */
export function pf_publish_sync_event(evt: pf_rt_sync_event): void {

  const redis = get_redis()
  if (!redis) return
  // - nothing to fan out when the server holds no indexable pets (no name/tier hashes). - \\
  if (evt.name_hashes.length === 0 && evt.tier_hashes.length === 0) return
  try { void redis.publish(__PF_RT_CHANNEL, JSON.stringify(evt)) }
  catch { /* best-effort — a dropped fanout just means the subscriber re-queries next tick */ }

}

let __sub    : Redis | null = null
let __started = false

/**
 * @description start the dedicated `pf:rt` subscriber ONCE per process. each event is matched against
 *   the LOCAL subscribers in that place and pushed as a `match`. uses a dedicated connection (a
 *   subscriber-mode ioredis client can't run normal commands) — mirrors regional_invalidation. no-op
 *   without Redis. called from server.ts boot.
 * @returns {void}
 */
export function start_pet_finder_rt_subscriber(): void {

  if (__started) return
  const __base = get_redis()
  if (!__base) return

  try {
    __sub = __base.duplicate()
  } catch (e) {
    console.log('[ - PF_RT - ] subscriber init failed:', (e as Error).message)
    return
  }
  __started = true

  __sub.on('error', (err: Error) => console.log('[ - PF_RT - ] subscriber error:', err.message))
  __sub.subscribe(__PF_RT_CHANNEL).catch((e: Error) => console.log('[ - PF_RT - ] subscribe failed:', e.message))

  __sub.on('message', (__channel: string, __payload: string) => {
    if (__channel !== __PF_RT_CHANNEL) return
    void __fanout(__payload).catch(() => { /* never let one bad event kill the subscriber */ })
  })

  console.log('[ - PF_RT - ] pet-finder realtime subscriber armed')

}

/**
 * @description match one sync event against the local subscribers in its place and push the fresh
 *   record to each. the event's hashes decide the match; the actual pushed payload is always REFETCHED
 *   from Redis (pf_record_for_job) so a forged/stale event can never inject server data into a client.
 * @param {string} payload - JSON pf_rt_sync_event
 * @returns {Promise<void>}
 */
async function __fanout(payload: string): Promise<void> {

  let __evt: pf_rt_sync_event
  try { __evt = JSON.parse(payload) as pf_rt_sync_event } catch { return }
  if (!__evt || typeof __evt.place_id !== 'number' || typeof __evt.job_id !== 'string') return

  const __ids = __by_place().get(__evt.place_id)
  if (!__ids || __ids.size === 0) return

  const __evt_names = Array.isArray(__evt.name_hashes) ? __evt.name_hashes : []
  const __evt_tiers = Array.isArray(__evt.tier_hashes) ? __evt.tier_hashes : []

  // - collect the connections this event actually matches BEFORE the async refetch, so we fetch the - \\
  // - record at most once and only when at least one subscriber wants it.                            - \\
  const __targets: pf_ws_conn[] = []
  const __now = Date.now()
  for (const __id of __ids) {
    const __conn = __conns().get(__id)
    if (!__conn || !__conn.subscribed) continue
    if (__conn.exclude_job && __conn.exclude_job === __evt.job_id) continue
    if (!__hash_intersects(__conn, __evt_names, __evt_tiers)) continue
    if (__push_throttled(__conn, __evt.job_id, __now)) continue
    __targets.push(__conn)
  }
  if (__targets.length === 0) return

  const __server = await pf_record_for_job(__evt.job_id)
  if (!__server) return

  for (const __conn of __targets) {
    __mark_pushed(__conn, __evt.job_id, __now)
    pf_ws_send(__conn, { t: 'match', server: __server })
  }

}

// - does the synced server hold a pet the subscriber is hunting (by name OR tier)? iterate the (small) - \\
// - target sets against the event's hash arrays. - \\
function __hash_intersects(conn: pf_ws_conn, evt_names: string[], evt_tiers: string[]): boolean {

  for (const __h of evt_names) if (conn.name_hashes.has(__h)) return true
  for (const __h of evt_tiers) if (conn.tier_hashes.has(__h)) return true
  return false

}

// - true when we pushed this job to this conn within the throttle window. - \\
function __push_throttled(conn: pf_ws_conn, job_id: string, now: number): boolean {

  const __last = conn.last_push.get(job_id)
  return __last !== undefined && now - __last < __PUSH_THROTTLE_MS

}

// - stamp the push time, evicting the oldest entry when the per-conn throttle map is full. - \\
function __mark_pushed(conn: pf_ws_conn, job_id: string, now: number): void {

  if (conn.last_push.size >= __PUSH_MAP_CAP && !conn.last_push.has(job_id)) {
    const __oldest = conn.last_push.keys().next().value
    if (__oldest !== undefined) conn.last_push.delete(__oldest)
  }
  conn.last_push.set(job_id, now)

}
