import { get_supabase } from '@core/database/supabase'

// - project_banned_hwids DAL — covers FFA tampers (no users row to ban) + defense-in-depth on   - \\
// - whitelisted tampers. v9.auth_init checks this BEFORE resolve_key so a banned HWID never even - \\
// - gets the key resolution latency budget; v9_tamper_kick writes here on every tamper detection. - \\

// !!! TYPES !!! \\

export interface banned_hwid_row {
  id              : string
  project_id      : string
  hwid_hash       : string
  ban_reason      : string | null
  ban_until       : number | null
  source          : string
  // - data-only field added in migration 036 to help admins identify WHO got banned without - \\
  // - cross-referencing users by hwid_hash. best-effort: null when unavailable.              - \\
  roblox_username : string | null
  // - migration 037: explicit "first banned at" timestamp + IP hash of the ban-triggering request. - \\
  // - banned_at is NEVER overwritten on upsert (extension keeps original ban time visible).         - \\
  // - ip_hash is null for legacy / manual rows that pre-date migration 037.                          - \\
  banned_at       : string
  ip_hash         : string | null
  created_at      : string
}

// !!! API !!! \\

/**
 * @description return the active ban row for (project, hwid) or null. expired bans (ban_until in
 *   the past) are treated as inactive and return null — the row stays in the table for audit
 *   purposes (cron sweep can reap later if needed).
 * @param {string} project_id
 * @param {string} hwid_hash
 * @returns {Promise<banned_hwid_row | null>}
 */
export async function banned_hwid_check(

  project_id: string,
  hwid_hash : string,

): Promise<banned_hwid_row | null> {

  const { data, error } = await get_supabase()
    .from('project_banned_hwids')
    .select('*')
    .eq('project_id', project_id)
    .eq('hwid_hash',  hwid_hash)
    .maybeSingle()

  if (error) return null
  if (!data)  return null

  const __row = data as banned_hwid_row
  // - active iff permanent (null) OR future expiry. expired rows are silently dropped here. - \\
  if (__row.ban_until == null) return __row
  const __now_s = Math.floor(Date.now() / 1000)
  if (__row.ban_until > __now_s) return __row
  return null

}

/**
 * @description hard-delete the ban row for (project, hwid). idempotent: silent no-op when the row
 *   doesn't exist. used by the dashboard unban path to clear the orphaned HWID blacklist entry that
 *   `v9_tamper_kick` writes alongside `users.status='banned'` — without this cleanup, an admin who
 *   toggles "Blacklist user" off would still see the user blocked at /v9/init by the HWID gate.
 *   prefers DELETE over flipping ban_until=0 so the audit trail stays clean and the partial index
 *   stays small.
 * @param {string} project_id
 * @param {string} hwid_hash
 * @returns {Promise<void>}
 */
export async function banned_hwid_remove(

  project_id: string,
  hwid_hash : string,

): Promise<void> {

  const { error } = await get_supabase()
    .from('project_banned_hwids')
    .delete()
    .eq('project_id', project_id)
    .eq('hwid_hash',  hwid_hash)

  if (error) throw error

}

/**
 * @description upsert a ban row. when (project_id, hwid_hash) already exists, EXTEND ban_until to
 *   the maximum of current vs new (so a 24h loader-side ban followed by a permanent server-side ban
 *   stays permanent). idempotent — calling repeatedly with the same args is a no-op modulo the
 *   ban_until extension.
 * @param {object} input
 * @returns {Promise<void>}
 */
export async function banned_hwid_add(input: {

  project_id      : string
  hwid_hash       : string
  reason          : string
  ban_until      ?: number | null                 // - unix seconds; null = permanent          - \\
  source          : string                         // - 'tamper_N' or 'manual'                  - \\
  roblox_username?: string | null                  // - data-only; null = unavailable           - \\
  ip_hash        ?: string | null                  // - hashed IP at ban time; null = unknown   - \\

}): Promise<void> {

  const __sb = get_supabase()

  // - read existing to compute the merged ban_until (null wins over any number = permanent). - \\
  const { data: __existing } = await __sb
    .from('project_banned_hwids')
    .select('ban_until')
    .eq('project_id', input.project_id)
    .eq('hwid_hash',  input.hwid_hash)
    .maybeSingle()

  let __merged_until: number | null
  if (__existing) {
    const __cur = (__existing as { ban_until: number | null }).ban_until
    if (__cur === null || input.ban_until === undefined || input.ban_until === null) {
      __merged_until = null                                                          // - permanent absorbs all - \\
    } else {
      __merged_until = Math.max(__cur, input.ban_until)                             // - extend, never shorten - \\
    }
  } else {
    __merged_until = input.ban_until ?? null
  }

  // - upsert fields. roblox_username + ip_hash are ONLY written when caller supplied a non-null    - \\
  // - value, so a subsequent ban (extension) that lacks them doesn't clobber known-good values     - \\
  // - from the original ban. banned_at is INTENTIONALLY omitted from the upsert payload — postgres - \\
  // - default(now()) only fires on INSERT, so existing rows keep their original banned_at.           - \\
  const __upsert_payload: Record<string, unknown> = {
    project_id : input.project_id,
    hwid_hash  : input.hwid_hash,
    ban_reason : input.reason,
    ban_until  : __merged_until,
    source     : input.source,
  }
  if (input.roblox_username) __upsert_payload.roblox_username = input.roblox_username
  if (input.ip_hash)         __upsert_payload.ip_hash         = input.ip_hash

  const { error } = await __sb
    .from('project_banned_hwids')
    .upsert(__upsert_payload, { onConflict: 'project_id,hwid_hash' })

  if (error) throw error

}
