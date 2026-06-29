import { randomBytes } from 'node:crypto'
import { get_supabase } from '@integrations/db/supabase'

// - DB-backed pending cache for the /set_panel three-step flow. -\\
// - The loader text is too large for a Discord custom_id, so handlers pass a short nonce. -\\

export interface panel_setup_pending {
  invoker_id         : string                   // - only the original /set_panel invoker can finish -\\
  guild_id           : string
  channel_id         : string
  manager_role_id    : string
  buyer_role_id      : string
  loader_script_text : string                   // - validated UTF-8 source from the uploaded attachment -\\
  project_uuid     ? : string                   // - filled by the project picker -\\
  project_name     ? : string                   // - used as the modal's title default -\\
}

interface __record extends panel_setup_pending {
  nonce     : string
  expires_at: string
}

const __collection  = 'bot_panel_setup_pending'
const __select_cols = 'nonce, invoker_id, guild_id, channel_id, manager_role_id, buyer_role_id, loader_script_text, project_uuid, project_name, expires_at'
const __ttl_ms      = 30 * 60 * 1000  // - 30 minutes, refreshed after project pick. -\\

/**
 * @description return the next expiry timestamp for a pending setup record.
 * @returns {string}
 */
function __expires_at(): string {

  return new Date(Date.now() + __ttl_ms).toISOString()

}

/**
 * @description strip DB-only fields before returning the pending setup payload to handlers.
 * @param {__record} record
 * @returns {panel_setup_pending}
 */
function __payload(record: __record): panel_setup_pending {

  const { nonce, expires_at, ...payload } = record
  return payload

}

/**
 * @description delete expired setup rows. called on access so no timer is needed.
 * @returns {Promise<void>}
 */
async function __sweep(): Promise<void> {

  const { error } = await get_supabase()
    .from(__collection)
    .delete()
    .lt('expires_at', new Date().toISOString())

  if (error) throw error

}

/**
 * @description short URL-safe random nonce: 8 base64url chars from 6 bytes (48 bits of entropy).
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
 * @returns {Promise<string>}
 */
export async function stash_panel_setup(record: panel_setup_pending): Promise<string> {

  await __sweep()
  const __id = __nonce()

  const { error } = await get_supabase()
    .from(__collection)
    .insert({
      nonce              : __id,
      invoker_id         : record.invoker_id,
      guild_id           : record.guild_id,
      channel_id         : record.channel_id,
      manager_role_id    : record.manager_role_id,
      buyer_role_id      : record.buyer_role_id,
      loader_script_text : record.loader_script_text,
      project_uuid       : record.project_uuid ?? null,
      project_name       : record.project_name ?? null,
      expires_at         : __expires_at(),
    })

  if (error) throw error
  return __id

}

/**
 * @description peek at a pending record by nonce without removing it. used by the picker to fill
 *   the modal's pre-fill values; the modal handler later pops the same record on submit.
 * @param {string} nonce
 * @returns {Promise<panel_setup_pending | null>}
 */
export async function peek_panel_setup(nonce: string): Promise<panel_setup_pending | null> {

  await __sweep()
  const { data, error } = await get_supabase()
    .from(__collection)
    .select(__select_cols)
    .eq('nonce', nonce)
    .gt('expires_at', new Date().toISOString())
    .maybeSingle()

  if (error) throw error
  if (!data) return null

  return __payload(data as __record)

}

/**
 * @description patch fields on an existing pending record. returns false when the nonce is unknown
 *   or expired.
 * @param {string} nonce
 * @param {Partial<panel_setup_pending>} patch
 * @param {string} invoker_id
 * @returns {Promise<boolean>}
 */
export async function patch_panel_setup(nonce: string, patch: Partial<panel_setup_pending>, invoker_id?: string): Promise<boolean> {

  await __sweep()
  let __query = get_supabase()
    .from(__collection)
    .update({ ...patch, expires_at: __expires_at() })
    .eq('nonce', nonce)
    .gt('expires_at', new Date().toISOString())

  if (invoker_id) __query = __query.eq('invoker_id', invoker_id)

  const { data, error } = await __query
    .select('nonce')
    .maybeSingle()

  if (error) throw error
  return !!data

}

/**
 * @description retrieve and delete a pending record by nonce. returns null when missing or expired.
 * @param {string} nonce
 * @param {string} invoker_id
 * @returns {Promise<panel_setup_pending | null>}
 */
export async function pop_panel_setup(nonce: string, invoker_id?: string): Promise<panel_setup_pending | null> {

  await __sweep()
  let __query = get_supabase()
    .from(__collection)
    .delete()
    .eq('nonce', nonce)
    .gt('expires_at', new Date().toISOString())

  if (invoker_id) __query = __query.eq('invoker_id', invoker_id)

  const { data, error } = await __query
    .select(__select_cols)
    .maybeSingle()

  if (error) throw error
  if (!data) return null

  return __payload(data as __record)

}
