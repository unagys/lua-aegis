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
// - keeps working. WS delivery claims a row before send and acknowledges it afterwards,   - \\
// - so a vanished socket cannot discard an undelivered toast.                             - \\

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
const __claim_lease_s = 60

const __q_key       = (session_id: string) => `obnd:q:${session_id}`
const __claim_key   = (id: string)         => `obnd:clm:${id}`
const __dlv_key     = (id: string)         => `obnd:dlv:${id}`
const __claim_prefix = 'obnd:clm:'
const __dlv_prefix   = 'obnd:dlv:'

// - Heartbeats consume only unclaimed rows. A claimed row stays in the list until WS send succeeds, so - \\
// - a claim lease expiry recovers it after a process/socket failure instead of dropping it.             - \\
const __redis_drain_lua = `
local entries = redis.call('LRANGE', KEYS[1], 0, -1)
local drained = {}
for _, raw in ipairs(entries) do
  local ok, row = pcall(cjson.decode, raw)
  if not ok or type(row) ~= 'table' or type(row.id) ~= 'string' or type(row.expires_at) ~= 'string' then
    redis.call('LREM', KEYS[1], 1, raw)
  elseif row.expires_at <= ARGV[1] then
    redis.call('LREM', KEYS[1], 1, raw)
  elseif redis.call('EXISTS', ARGV[2] .. row.id) == 0 then
    local removed = redis.call('LREM', KEYS[1], 1, raw)
    if removed > 0 then
      redis.call('SET', ARGV[3] .. row.id, '1', 'EX', ARGV[4])
      table.insert(drained, raw)
    end
  end
end
return drained
`

// - Claim without removing from the durable Redis list. The claim key is the exclusive heartbeat/WS - \\
// - fence and its TTL makes an abandoned claim recoverable.                                        - \\
const __redis_claim_lua = `
local entries = redis.call('LRANGE', KEYS[1], 0, -1)
local claimed = {}
for _, raw in ipairs(entries) do
  local ok, row = pcall(cjson.decode, raw)
  if not ok or type(row) ~= 'table' or type(row.id) ~= 'string' or type(row.expires_at) ~= 'string' then
    redis.call('LREM', KEYS[1], 1, raw)
  elseif row.expires_at <= ARGV[1] then
    redis.call('LREM', KEYS[1], 1, raw)
  elseif redis.call('SET', ARGV[2] .. row.id, ARGV[3], 'EX', ARGV[4], 'NX') then
    table.insert(claimed, raw)
  end
end
return claimed
`

// - Acknowledge only the owner of a live claim. Removing by immutable id avoids serialisation-order - \\
// - assumptions while setting the sync marker in the same Redis transaction.                         - \\
const __redis_ack_lua = `
if redis.call('GET', KEYS[2]) ~= ARGV[1] then return 0 end
local entries = redis.call('LRANGE', KEYS[1], 0, -1)
for _, raw in ipairs(entries) do
  local ok, row = pcall(cjson.decode, raw)
  if ok and type(row) == 'table' and row.id == ARGV[2] then
    local removed = redis.call('LREM', KEYS[1], 1, raw)
    redis.call('DEL', KEYS[2])
    if removed > 0 then
      redis.call('SET', KEYS[3], '1', 'EX', ARGV[3])
      return 1
    end
    return 0
  end
end
redis.call('DEL', KEYS[2])
return 0
`

const __redis_release_lua = `
if redis.call('GET', KEYS[1]) ~= ARGV[1] then return 0 end
return redis.call('DEL', KEYS[1])
`

const __clamp_ttl = (ttl_s?: number) => Math.max(1, Math.min(ttl_s ?? __default_ttl_s, 60 * 60))

export interface outbound_message_claim {
  session_id  : string
  claim_id    : string
  claim_until : string
  messages    : outbound_message_row[]
}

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
 * @description drain deliverable toasts for an authenticated HTTP heartbeat. Rows claimed by the
 *   WebSocket pump remain pending until their claim is acknowledged or released, preventing an
 *   HTTP response from duplicating an in-flight WS frame. Non-fatal on storage errors.
 * @param {string} session_id
 * @returns {Promise<string[]>}
 */
export async function outbound_drain_for_session(session_id: string): Promise<string[]> {

  const redis = get_redis()

  if (redis) {
    try {
      const __raw = await redis.eval(
        __redis_drain_lua,
        1,
        __q_key(session_id),
        new Date().toISOString(),
        __claim_prefix,
        __dlv_prefix,
        String(__dlv_ttl_s),
      ) as string[] | null
      if (!__raw || __raw.length === 0) return []

      const __payloads: string[] = []

      for (const __s of __raw) {
        let __row: outbound_message_row
        try { __row = JSON.parse(__s) } catch { continue }
        __payloads.push(__row.payload)
      }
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
      .lte('created_at',  __now_iso)
      .select('payload')

    if (error) return []
    return (data as { payload: string }[] | null)?.map(r => r.payload) ?? []

  } catch {
    return []
  }

}

function __claim_message_ids(claim: outbound_message_claim, message_ids?: readonly string[]): string[] {

  const allowed = new Set(claim.messages.map(message => message.id))
  const selected = message_ids == null ? [...allowed] : message_ids.filter(id => allowed.has(id))
  return [...new Set(selected)]

}

async function __claim_from_postgres(

  session_id : string,
  claim_id   : string,
  claim_until: string,

): Promise<outbound_message_claim | null> {

  // - The legacy table has no claim column. A short future timestamp is a recoverable lease and release - \\
  // - restores the exact original value before a caller returns.                                    - \\
  const __now_iso = new Date().toISOString()
  const sb        = get_supabase()
  const { data: candidates, error: candidates_error } = await sb
    .from('script_outbound_messages')
    .select('*')
    .eq('session_id', session_id)
    .is('delivered_at', null)
    .gt('expires_at',  __now_iso)
    .lte('created_at', __now_iso)
    .order('created_at', { ascending: true })

  if (candidates_error) throw candidates_error
  const rows = (candidates as outbound_message_row[] | null) ?? []
  if (rows.length === 0) return null

  const ids = rows.map(row => row.id)
  const { data: claimed, error: claimed_error } = await sb
    .from('script_outbound_messages')
    .update({ created_at: claim_until })
    .eq('session_id', session_id)
    .in('id', ids)
    .is('delivered_at', null)
    .gt('expires_at',  __now_iso)
    .lte('created_at', __now_iso)
    .select('id')

  if (claimed_error) throw claimed_error
  const claimed_ids = new Set(((claimed as { id: string }[] | null) ?? []).map(row => row.id))
  const messages    = rows.filter(row => claimed_ids.has(row.id))
  if (messages.length === 0) return null

  return { session_id, claim_id, claim_until, messages }

}

/**
 * @description lease currently deliverable messages for WebSocket delivery without marking them
 *   delivered. A failed or abandoned lease becomes heartbeat-deliverable after the short lease.
 * @param {string} session_id
 * @returns {Promise<outbound_message_claim | null>}
 */
export async function outbound_claim_for_session(session_id: string): Promise<outbound_message_claim | null> {

  const claim_id    = randomUUID()
  const claim_until = new Date(Date.now() + __claim_lease_s * 1000).toISOString()
  const redis       = get_redis()

  if (redis) {
    try {
      const raw = await redis.eval(
        __redis_claim_lua,
        1,
        __q_key(session_id),
        new Date().toISOString(),
        __claim_prefix,
        claim_id,
        String(__claim_lease_s),
      ) as string[] | null
      if (!raw || raw.length === 0) return null

      const messages: outbound_message_row[] = []
      for (const value of raw) {
        try { messages.push(JSON.parse(value) as outbound_message_row) } catch { /* Lua already removed malformed rows */ }
      }
      return messages.length === 0 ? null : { session_id, claim_id, claim_until, messages }
    } catch {
      return null
    }
  }

  try {
    return await __claim_from_postgres(session_id, claim_id, claim_until)
  } catch {
    return null
  }

}

/**
 * @description mark one claimed message delivered only after its WebSocket frame was accepted.
 * @param {outbound_message_claim} claim
 * @param {string} message_id
 * @returns {Promise<boolean>}
 */
export async function outbound_ack_claim(

  claim     : outbound_message_claim,
  message_id: string,

): Promise<boolean> {

  const message = claim.messages.find(candidate => candidate.id === message_id)
  if (!message) return false
  const redis = get_redis()

  if (redis) {
    try {
      const result = await redis.eval(
        __redis_ack_lua,
        3,
        __q_key(claim.session_id),
        __claim_key(message_id),
        __dlv_key(message_id),
        claim.claim_id,
        message_id,
        String(__dlv_ttl_s),
      )
      return Number(result) === 1
    } catch {
      return false
    }
  }

  try {
    const { data, error } = await get_supabase()
      .from('script_outbound_messages')
      .update({
        created_at  : message.created_at,
        delivered_at: new Date().toISOString(),
      })
      .eq('id', message_id)
      .eq('session_id', claim.session_id)
      .is('delivered_at', null)
      .eq('created_at', claim.claim_until)
      .select('id')
      .maybeSingle()

    if (error) return false
    return data != null
  } catch {
    return false
  }

}

/**
 * @description release unacknowledged messages from one WebSocket claim. Redis keeps the rows in
 *   its queue throughout; the Postgres fallback restores their original ordering timestamp.
 * @param {outbound_message_claim} claim
 * @param {readonly string[]} [message_ids]
 * @returns {Promise<void>}
 */
export async function outbound_release_claim(

  claim       : outbound_message_claim,
  message_ids?: readonly string[],

): Promise<void> {

  const ids = __claim_message_ids(claim, message_ids)
  if (ids.length === 0) return

  const redis = get_redis()
  if (redis) {
    const pipe = redis.pipeline()
    for (const id of ids) {
      pipe.eval(__redis_release_lua, 1, __claim_key(id), claim.claim_id)
    }
    try { await pipe.exec() } catch { /* Expiring claim keys recover delivery without a caller retry. */ }
    return
  }

  const message_by_id = new Map(claim.messages.map(message => [message.id, message]))
  await Promise.all(ids.map(async id => {
    const message = message_by_id.get(id)
    if (!message) return
    await get_supabase()
      .from('script_outbound_messages')
      .update({ created_at: message.created_at })
      .eq('id', id)
      .eq('session_id', claim.session_id)
      .is('delivered_at', null)
      .eq('created_at', claim.claim_until)
  })).catch(() => {})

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
