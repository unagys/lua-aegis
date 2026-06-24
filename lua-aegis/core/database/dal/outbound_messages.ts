import { randomUUID }  from 'crypto'
import { get_supabase } from '@core/database/supabase'
import { get_redis }    from '@core/cache/redis'

// - script_outbound_messages — toast queue from bot → running script sessions.        - \\
// - producer: bot via /api/v3/projects/.../sessions/.../message endpoint.             - \\
// - consumer: heartbeat handler + WS pump — drain undelivered toasts for a session.   - \\
// -                                                                                     - \\
// - STORAGE: Redis-first (zero Supabase egress on the per-beat drain — the single       - \\
// - biggest egress source). list `obnd:q:<session_id>` holds pending toasts; a per-id    - \\
// - marker `obnd:dlv:<id>` records delivery so the sync-API ack (outbound_is_delivered)  - \\
// - keeps working. when Redis is unavailable every function falls back to the PG table    - \\
// - verbatim — same graceful-degradation contract as the rest of core/cache.             - \\

export interface outbound_message_row {
  id           : string
  session_id   : string
  project_id   : string | null
  user_id      : string | null
  payload      : string
  created_at   : string
  delivered_at : string | null
  expires_at   : string
}

// - default TTL — matches the table default (5 minutes); duplicated client-side so callers can override - \\
const __default_ttl_s = 5 * 60

// - delivered-marker lifetime. must outlast any sync-API wait window (wait_for_session_terminated) so a - \\
// - drained toast still reads as delivered while the caller polls. 1h is plenty + tiny footprint.       - \\
const __dlv_ttl_s = 60 * 60

const __q_key   = (session_id: string) => `obnd:q:${session_id}`
const __dlv_key = (id: string)         => `obnd:dlv:${id}`

// - atomic drain: snapshot the whole list + delete it in one server-side step so a concurrent enqueue  - \\
// - or the twin WS-pump drain can't double-deliver. KEYS[1] = the queue key. returns the raw entries.  - \\
const __drain_lua = "local i = redis.call('LRANGE', KEYS[1], 0, -1) redis.call('DEL', KEYS[1]) return i"

const __clamp_ttl = (ttl_s?: number) => Math.max(1, Math.min(ttl_s ?? __default_ttl_s, 60 * 60))

/**
 * @description enqueue a toast message for a session. expires after ttl_s seconds (default 300).
 *   Redis-first; falls back to the PG table when Redis is unavailable.
 * @param {object} input
 * @returns {Promise<outbound_message_row>}
 */
export async function outbound_enqueue(input: {

  session_id  : string
  project_id ?: string | null
  user_id    ?: string | null
  payload     : string
  ttl_s      ?: number

}): Promise<outbound_message_row> {

  const __ttl_s = __clamp_ttl(input.ttl_s)
  const __now   = Date.now()
  const __row: outbound_message_row = {
    id          : randomUUID(),
    session_id  : input.session_id,
    project_id  : input.project_id ?? null,
    user_id     : input.user_id    ?? null,
    payload     : input.payload,
    created_at  : new Date(__now).toISOString(),
    delivered_at: null,
    expires_at  : new Date(__now + __ttl_s * 1000).toISOString(),
  }

  const redis = get_redis()
  if (redis) {
    const __key = __q_key(input.session_id)
    await redis.pipeline()
      .rpush(__key, JSON.stringify(__row))
      .expire(__key, __ttl_s)
      .exec()
    return __row
  }

  // - PG fallback - \\
  const { data, error } = await get_supabase()
    .from('script_outbound_messages')
    .insert({
      session_id : input.session_id,
      project_id : input.project_id ?? null,
      user_id    : input.user_id    ?? null,
      payload    : input.payload,
      expires_at : __row.expires_at,
    })
    .select()
    .single()

  if (error) throw error
  return data as outbound_message_row

}

/**
 * @description batch-enqueue the same payload for many sessions. used by the script-broadcast
 *   endpoint to fan-out one owner message to every active session running a script. Redis-first
 *   (one pipeline); PG fallback collapses to a single INSERT. returns the count enqueued.
 * @param {object} input
 * @returns {Promise<number>}
 */
export async function outbound_enqueue_bulk(input: {

  rows  : { session_id: string; project_id?: string | null; user_id?: string | null }[]
  payload: string
  ttl_s ?: number

}): Promise<number> {

  if (input.rows.length === 0) return 0

  const __ttl_s     = __clamp_ttl(input.ttl_s)
  const __now       = Date.now()
  const __expires_at = new Date(__now + __ttl_s * 1000).toISOString()

  const redis = get_redis()
  if (redis) {
    const __pipe = redis.pipeline()
    for (const r of input.rows) {
      const __key = __q_key(r.session_id)
      const __row: outbound_message_row = {
        id          : randomUUID(),
        session_id  : r.session_id,
        project_id  : r.project_id ?? null,
        user_id     : r.user_id    ?? null,
        payload     : input.payload,
        created_at  : new Date(__now).toISOString(),
        delivered_at: null,
        expires_at  : __expires_at,
      }
      __pipe.rpush(__key, JSON.stringify(__row)).expire(__key, __ttl_s)
    }
    await __pipe.exec()
    return input.rows.length
  }

  // - PG fallback - \\
  const inserts = input.rows.map(r => ({
    session_id : r.session_id,
    project_id : r.project_id ?? null,
    user_id    : r.user_id    ?? null,
    payload    : input.payload,
    expires_at : __expires_at,
  }))

  const { data, error } = await get_supabase()
    .from('script_outbound_messages')
    .insert(inserts)
    .select('id')

  if (error) throw error
  return (data as { id: string }[] | null)?.length ?? 0

}

/**
 * @description drain undelivered toasts for a session — atomically claims them and returns the
 *   payloads. Redis path pops the whole queue in one Lua step + stamps per-id delivered markers.
 *   non-fatal: returns [] on any error so the heartbeat path never breaks on toast plumbing.
 * @param {string} session_id
 * @returns {Promise<string[]>}
 */
export async function outbound_drain_for_session(session_id: string): Promise<string[]> {

  const redis = get_redis()

  if (redis) {
    try {
      const __raw = await redis.eval(__drain_lua, 1, __q_key(session_id)) as string[] | null
      if (!__raw || __raw.length === 0) return []

      const __now      = Date.now()
      const __payloads: string[] = []
      const __pipe     = redis.pipeline()

      for (const __s of __raw) {
        let __row: outbound_message_row
        try { __row = JSON.parse(__s) } catch { continue }
        if (new Date(__row.expires_at).getTime() <= __now) continue   // - skip stale toasts - \\
        __payloads.push(__row.payload)
        __pipe.set(__dlv_key(__row.id), '1', 'EX', __dlv_ttl_s)       // - ack marker for sync-API - \\
      }
      if (__payloads.length) await __pipe.exec()
      return __payloads
    } catch {
      return []
    }
  }

  // - PG fallback - \\
  try {
    const __now_iso = new Date().toISOString()

    const { data, error } = await get_supabase()
      .from('script_outbound_messages')
      .update({ delivered_at: __now_iso })
      .eq('session_id', session_id)
      .is('delivered_at', null)
      .gt('expires_at',   __now_iso)
      .select('payload')

    if (error) return []
    return (data as { payload: string }[] | null)?.map(r => r.payload) ?? []

  } catch {
    return []
  }

}

/**
 * @description list undelivered toasts for a session WITHOUT claiming them (debug / admin).
 * @param {string} session_id
 * @returns {Promise<outbound_message_row[]>}
 */
export async function outbound_list_for_session(session_id: string): Promise<outbound_message_row[]> {

  const redis = get_redis()

  if (redis) {
    const __raw = await redis.lrange(__q_key(session_id), 0, -1)
    const __now = Date.now()
    return __raw
      .map(s => { try { return JSON.parse(s) as outbound_message_row } catch { return null } })
      .filter((r): r is outbound_message_row => r != null && new Date(r.expires_at).getTime() > __now)
      .sort((a, b) => a.created_at.localeCompare(b.created_at))
  }

  // - PG fallback - \\
  const __now_iso = new Date().toISOString()

  const { data, error } = await get_supabase()
    .from('script_outbound_messages')
    .select('*')
    .eq('session_id', session_id)
    .is('delivered_at', null)
    .gt('expires_at',   __now_iso)
    .order('created_at', { ascending: true })

  if (error) throw error
  return (data as outbound_message_row[]) ?? []

}

/**
 * @description has this toast been picked up by either transport (WS pump or heartbeat drain)?
 *   Redis path checks the per-id delivered marker stamped at drain time; PG path reads delivered_at.
 *   used by the sync-API (/shutdown, /message) to wait for confirmed delivery.
 * @param {string} id
 * @returns {Promise<boolean>}
 */
export async function outbound_is_delivered(id: string): Promise<boolean> {

  const redis = get_redis()

  if (redis) {
    try { return (await redis.exists(__dlv_key(id))) === 1 } catch { return false }
  }

  // - PG fallback - \\
  const { data, error } = await get_supabase()
    .from('script_outbound_messages')
    .select('delivered_at')
    .eq('id', id)
    .maybeSingle()

  if (error) return false
  return data?.delivered_at != null

}

/**
 * @description delete expired / already-delivered PG rows older than 24h. safe to call from a cron.
 *   Redis entries auto-evict via key TTL, so this only matters for rows written during a PG-fallback
 *   window — harmless no-op when none exist.
 * @returns {Promise<void>}
 */
export async function outbound_purge_old(): Promise<void> {

  const __cutoff = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString()
  const __now    = new Date().toISOString()

  await get_supabase()
    .from('script_outbound_messages')
    .delete()
    .or(`expires_at.lt.${__now},and(delivered_at.not.is.null,delivered_at.lt.${__cutoff})`)

}
