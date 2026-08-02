const __pending_sessions = new Set<string>()

/**
 * @description claim the single authenticated WebSocket upgrade slot for a session.
 * @param {string} session_id
 * @param {boolean} owner_alive
 * @returns {boolean} true when the candidate may proceed
 */
export function claim_ws_upgrade(session_id: string, owner_alive: boolean): boolean {

  if (owner_alive || __pending_sessions.has(session_id)) return false
  __pending_sessions.add(session_id)
  return true

}

/**
 * @description release a pending authenticated WebSocket upgrade slot.
 * @param {string} session_id
 * @returns {void}
 */
export function release_ws_upgrade(session_id: string): void {

  __pending_sessions.delete(session_id)

}
