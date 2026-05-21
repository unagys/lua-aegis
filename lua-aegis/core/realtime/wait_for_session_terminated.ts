import * as sessions_dal from '@core/database/dal/sessions'
import * as outbound     from '@core/database/dal/outbound_messages'

// - polling helpers backing the sync-wait semantics on /users/{id}/shutdown and /users/{id}/message. - \\
// -                                                                                                   - \\
// - shutdown wait                                                                                      - \\
// -   we don't have a "loader acknowledged the kick" signal in the schema today (no terminated_at      - \\
// -   column, no ws ack channel wired for shutdown). the closest proxy: after force-expire, the loader  - \\
// -   will hit /heartbeat, get 401, and self-terminate within ~20s. the sessions row's expires_at is    - \\
// -   already in the past at that point, so the heartbeat handler may also delete the row.               - \\
// -   we treat a session as terminated when ANY of the following hold:                                   - \\
// -     1. session_get returns null (row expired off the active query — TTL filter or hard delete)        - \\
// -     2. session row's started flag has flipped to false (rare; loader-side cleanup if implemented)     - \\
// -     3. enough wall-clock time has passed since force-expire that the loader's next heartbeat must     - \\
// -        have fired and self-terminated (5s past expires_at as a safe lower bound)                       - \\
// -                                                                                                       - \\
// - message wait                                                                                          - \\
// -   outbound_messages rows have a `delivered_at` column that the loader stamps on heartbeat-drain.      - \\
// -   wait until every queued message id reports delivered=true, or timeout.                              - \\
// -                                                                                                       - \\
// - both helpers cap at 25s by default to stay well under typical CDN/proxy 30s response timeouts.         - \\

const __DEFAULT_TIMEOUT_MS = 25_000   // - keep below CF/edge 30s response cap -\\
const __DEFAULT_POLL_MS    =    500   // - 2 polls per second is plenty for the ~20s heartbeat cadence -\\

export interface terminated_summary {
  terminated : number
  pending    : number
  elapsed_ms : number
}

export interface delivered_summary {
  delivered  : number
  pending    : number
  elapsed_ms : number
}

/**
 * @description sleep for ms milliseconds. small util — kept inline so the helper has no deps.
 * @param {number} ms
 * @returns {Promise<void>}
 */
function __sleep(ms: number): Promise<void> {

  return new Promise(resolve => setTimeout(resolve, ms))

}

/**
 * @description poll the sessions table for the listed session ids until each is terminated or the
 *   timeout elapses. caller should already have called sessions_dal.session_force_expire on each id.
 * @param {string[]} session_ids
 * @param {{ timeout_ms?: number; poll_ms?: number }} opts
 * @returns {Promise<terminated_summary>}
 */
export async function wait_for_session_terminated(

  session_ids: string[],
  opts        : { timeout_ms?: number; poll_ms?: number } = {},

): Promise<terminated_summary> {

  if (session_ids.length === 0) {
    return { terminated: 0, pending: 0, elapsed_ms: 0 }
  }

  const __timeout = opts.timeout_ms ?? __DEFAULT_TIMEOUT_MS
  const __poll    = Math.max(100, opts.poll_ms ?? __DEFAULT_POLL_MS)
  const __started = Date.now()

  let __pending = new Set(session_ids)

  while (__pending.size > 0 && Date.now() - __started < __timeout) {

    // - re-query each pending session. a row that's missing from the active-TTL view (session_get) -\\
    // -  counts as terminated. sequential queries here are fine — pending count rarely exceeds ~10. -\\
    for (const __sid of Array.from(__pending)) {
      const __row = await sessions_dal.session_get(__sid).catch(() => undefined)
      if (__row === null) {
        // - row gone or already past expires_at TTL filter -\\
        __pending.delete(__sid)
        continue
      }
      if (__row && __row.started === false) {
        // - loader flipped started=false (graceful shutdown signal) -\\
        __pending.delete(__sid)
        continue
      }
      // - undefined here means a transient query error; retry next tick -\\
    }

    if (__pending.size === 0) break

    await __sleep(__poll)

  }

  return {
    terminated: session_ids.length - __pending.size,
    pending   : __pending.size,
    elapsed_ms: Date.now() - __started,
  }

}

/**
 * @description poll outbound_messages for the listed enqueued ids until each is delivered or the
 *   timeout elapses. caller should already have called outbound.outbound_enqueue and collected the
 *   resulting row ids.
 * @param {string[]} message_ids
 * @param {{ timeout_ms?: number; poll_ms?: number }} opts
 * @returns {Promise<delivered_summary>}
 */
export async function wait_for_messages_delivered(

  message_ids: string[],
  opts        : { timeout_ms?: number; poll_ms?: number } = {},

): Promise<delivered_summary> {

  if (message_ids.length === 0) {
    return { delivered: 0, pending: 0, elapsed_ms: 0 }
  }

  const __timeout = opts.timeout_ms ?? __DEFAULT_TIMEOUT_MS
  const __poll    = Math.max(100, opts.poll_ms ?? __DEFAULT_POLL_MS)
  const __started = Date.now()

  let __pending = new Set(message_ids)

  while (__pending.size > 0 && Date.now() - __started < __timeout) {

    for (const __mid of Array.from(__pending)) {
      const __delivered = await outbound.outbound_is_delivered(__mid).catch(() => false)
      if (__delivered) __pending.delete(__mid)
    }

    if (__pending.size === 0) break

    await __sleep(__poll)

  }

  return {
    delivered : message_ids.length - __pending.size,
    pending   : __pending.size,
    elapsed_ms: Date.now() - __started,
  }

}
