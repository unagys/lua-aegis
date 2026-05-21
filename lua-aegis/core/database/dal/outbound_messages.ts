import { get_supabase } from '@core/database/supabase'

// - script_outbound_messages DAL — toast queue from bot to running script sessions. - \\
// - producer: bot via /api/v3/projects/.../sessions/.../message endpoint.            - \\
// - consumer: heartbeat handler — drains undelivered rows for the session_id.        - \\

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

/**
 * @description enqueue a toast message for a session. expires after ttl_s seconds (default 300).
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

  const __ttl_s     = Math.max(1, Math.min(input.ttl_s ?? __default_ttl_s, 60 * 60))
  const __expires_at = new Date(Date.now() + __ttl_s * 1000).toISOString()

  const { data, error } = await get_supabase()
    .from('script_outbound_messages')
    .insert({
      session_id : input.session_id,
      project_id : input.project_id ?? null,
      user_id    : input.user_id    ?? null,
      payload    : input.payload,
      expires_at : __expires_at,
    })
    .select()
    .single()

  if (error) throw error
  return data as outbound_message_row

}

/**
 * @description batch-enqueue the same payload for many sessions in one INSERT. used by the
 *   script-broadcast endpoint to fan-out a single owner message to every active session running
 *   a script — N inserts collapsed into one round-trip + one transaction. each row inherits the
 *   same expires_at so delivery semantics match the per-session path. returns the count of rows
 *   actually inserted (may be less than `rows.length` if the DB rejected duplicates or other
 *   constraint hits, which today shouldn't happen but we honor it for caller observability).
 * @param {object} input
 * @returns {Promise<number>}
 */
export async function outbound_enqueue_bulk(input: {

  rows  : { session_id: string; project_id?: string | null; user_id?: string | null }[]
  payload: string
  ttl_s ?: number

}): Promise<number> {

  if (input.rows.length === 0) return 0

  const __ttl_s     = Math.max(1, Math.min(input.ttl_s ?? __default_ttl_s, 60 * 60))
  const __expires_at = new Date(Date.now() + __ttl_s * 1000).toISOString()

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
 * @description drain undelivered toast messages for a session — atomically marks them delivered=now() and returns the payloads.
 *   non-fatal: returns [] on any error so heartbeat path never breaks because of toast plumbing.
 * @param {string} session_id
 * @returns {Promise<string[]>}
 */
export async function outbound_drain_for_session(session_id: string): Promise<string[]> {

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
 * @description list undelivered toast messages for a session WITHOUT marking them delivered (debug / admin)
 * @param {string} session_id
 * @returns {Promise<outbound_message_row[]>}
 */
export async function outbound_list_for_session(session_id: string): Promise<outbound_message_row[]> {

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
 * @description has this row been picked up by either the WS pump or the heartbeat drain?
 *   `delivered_at` is set atomically inside outbound_drain_for_session, which both transports
 *   call — so a non-null value means the payload has been pushed out the wire.
 * @param {string} id
 * @returns {Promise<boolean>}
 */
export async function outbound_is_delivered(id: string): Promise<boolean> {

  const { data, error } = await get_supabase()
    .from('script_outbound_messages')
    .select('delivered_at')
    .eq('id', id)
    .maybeSingle()

  if (error) return false
  return data?.delivered_at != null

}

/**
 * @description delete expired or already-delivered rows older than 24h. safe to call from a cron.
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
