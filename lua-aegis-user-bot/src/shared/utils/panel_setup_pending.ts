import { randomBytes } from 'node:crypto'

// - in-memory pending-cache for the /set_panel three-step flow:                                     - \\
// -    1. /set_panel slash    → stash slash inputs (channel, roles, loader text), render Setup       - \\
// -                              Project picker keyed by nonce.                                       - \\
// -    2. project_pick select → patch pending with project_uuid + project_name, open the customize   - \\
// -                              modal keyed by the same nonce.                                       - \\
// -    3. customize modal     → pop pending, INSERT bot_guild_panels, post panel message.             - \\
// - loader_script_text is too large to fit in a Discord custom_id (100-char limit), so we keep the   - \\
// -  whole record server-side keyed by an 8-char base64url nonce. records auto-expire after 10 min.   - \\
// - process-local cache: bot restart drops every pending record; user re-runs /set_panel.              - \\

export interface panel_setup_pending {
  invoker_id         : string                   // - clicker check on the picker + modal: only the original /set_panel invoker can finish -\\
  guild_id           : string
  channel_id         : string
  manager_role_id    : string
  buyer_role_id      : string
  loader_script_text : string                   // - already-validated UTF-8 source from the uploaded attachment -\\
  project_uuid     ? : string                   // - filled in by the project_pick handler -\\
  project_name     ? : string                   // - filled at the same time, used as the modal's title default -\\
}

interface __record extends panel_setup_pending {
  expires_at: number
}

const __cache  = new Map<string, __record>()
const __ttl_ms = 10 * 60 * 1000  // - 10 minutes — long enough for human deliberation, short enough to bound RAM. -\\

/**
 * @description sweep expired entries on every access. keeps the map bounded without a periodic timer.
 * @returns {void}
 */
function __sweep(): void {

  const __now = Date.now()
  for (const [k, v] of __cache.entries()) {
    if (v.expires_at < __now) __cache.delete(k)
  }

}

/**
 * @description short URL-safe random nonce — 8 base64url chars from 6 bytes (48 bits of entropy).
 * @returns {string}
 */
function __nonce(): string {

  return randomBytes(6).toString('base64url')

}

/**
 * @description store a pending /set_panel record and return its nonce. callers embed the nonce in
 *   the picker select-menu's custom_id (`setup_project:<nonce>`) and the modal's custom_id
 *   (`panel_customize:<nonce>`).
 * @param {panel_setup_pending} record
 * @returns {string}
 */
export function stash_panel_setup(record: panel_setup_pending): string {

  __sweep()
  const __id = __nonce()
  __cache.set(__id, { ...record, expires_at: Date.now() + __ttl_ms })
  return __id

}

/**
 * @description peek at a pending record by nonce WITHOUT removing it. used by the picker to fill
 *   the modal's pre-fill values; the modal handler later pops the same record on submit.
 * @param {string} nonce
 * @returns {panel_setup_pending | null}
 */
export function peek_panel_setup(nonce: string): panel_setup_pending | null {

  __sweep()
  const __r = __cache.get(nonce)
  if (!__r) return null
  const { expires_at, ...record } = __r
  return record

}

/**
 * @description patch fields on an existing pending record (e.g., project_uuid + project_name after
 *   the picker resolves). returns false when the nonce is unknown / expired.
 * @param {string} nonce
 * @param {Partial<panel_setup_pending>} patch
 * @returns {boolean}
 */
export function patch_panel_setup(nonce: string, patch: Partial<panel_setup_pending>): boolean {

  __sweep()
  const __r = __cache.get(nonce)
  if (!__r) return false
  Object.assign(__r, patch)
  return true

}

/**
 * @description retrieve and delete a pending record by nonce. returns null if missing or expired —
 *   callers should reply with "this picker has expired, re-run /set_panel".
 * @param {string} nonce
 * @returns {panel_setup_pending | null}
 */
export function pop_panel_setup(nonce: string): panel_setup_pending | null {

  __sweep()
  const __r = __cache.get(nonce)
  if (!__r) return null
  __cache.delete(nonce)
  const { expires_at, ...record } = __r
  return record

}
