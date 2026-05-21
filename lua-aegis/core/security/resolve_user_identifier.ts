import * as users_dal      from '@core/database/dal/users'
import type { user_row }   from '@/models/db'

// - identifier resolver for the redesigned user-management API. accepts the path/query value the   - \\
// -  caller passed (`{discord_id|script_key|user_id}`) and returns the matching user row plus the   - \\
// -  identifier kind it actually matched. ordered detection: UUID → Discord snowflake → script_key.  - \\
// -  on miss in any branch we fall through to the next, so a user_id-shaped value that doesn't       - \\
// -  exist as a users row will still try the discord/key lookups before returning null.               - \\
// -                                                                                                  - \\
// - important: ordering is uuid → snowflake → key because:                                            - \\
// -   1. uuid + key shapes can collide (32-char alphanumeric with hyphens), uuid is more specific     - \\
// -   2. discord snowflake is pure numeric ≥17 digits, can't collide with uuid or key                  - \\
// -   3. key (32-char alphanumeric, no hyphens) is the broadest catch-all                              - \\

export type identifier_kind = 'user_id' | 'discord_id' | 'script_key'

export interface resolved_user {
  kind: identifier_kind
  user: user_row
}

const __uuid_re      = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const __snowflake_re = /^\d{17,20}$/
const __key_re       = /^[A-Za-z0-9]{32}$/

/**
 * @description detect which kind of identifier `raw` looks like, scoped to `project_id`. tries the
 *   most-specific shape first, falls through to the next on miss. returns null when none match.
 * @param {string} project_id - bot's project context (script_key + discord_id are project-scoped)
 * @param {string} raw        - the identifier string from URL path or query
 * @returns {Promise<resolved_user | null>}
 */
export async function resolve_user_identifier(

  project_id: string,
  raw       : string,

): Promise<resolved_user | null> {

  if (!raw) return null

  // - 1. UUID-shaped → try internal user_id first. user_by_id is global; we still want to scope the - \\
  // -    result to this project so an attacker can't probe across tenants by spraying UUIDs.        - \\
  if (__uuid_re.test(raw)) {
    const u = await users_dal.user_by_id(raw).catch(() => null)
    if (u && u.project_id === project_id) {
      return { kind: 'user_id', user: u }
    }
    // - fall through: a uuid-shaped value that doesn't match a user row may still be intended as -\\
    // -  another identifier shape (rare, but cheap to check).                                      -\\
  }

  // - 2. Discord snowflake — 17-20 numeric digits. always project-scoped via user_by_discord. -\\
  if (__snowflake_re.test(raw)) {
    const u = await users_dal.user_by_discord(project_id, raw).catch(() => null)
    if (u) return { kind: 'discord_id', user: u }
  }

  // - 3. script_key — 32-char alphanumeric. project-scoped via user_by_key. -\\
  if (__key_re.test(raw)) {
    const u = await users_dal.user_by_key(project_id, raw).catch(() => null)
    if (u) return { kind: 'script_key', user: u }
  }

  return null

}
