// - lightweight WebSocket runtime capability flag. standard Next.js servers leave it disabled; - \
// - server.boot.ts enables it before loading the custom HTTP + WebSocket runtime.                - \

/**
 * @description report whether this runtime accepts Lua Aegis WebSocket upgrades. start and resume
 *   responses use this flag to avoid issuing a token that would make an executor probe a dead route.
 * @returns {boolean} true when the custom WebSocket runtime is active
 */
export function ws_upgrade_enabled(): boolean {

  return process.env.LUA_AEGIS_WS_ENABLED === '1'

}
