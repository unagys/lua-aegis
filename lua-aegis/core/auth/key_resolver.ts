// - unified key resolver — dispatches lookup across the live tables (users, unused_keys) - \\
// - on first claim of an unused key, MOVES the row from `unused_keys` → `users` (insert-then-delete) - \\
// - returns a normalized `key_lookup_result` regardless of which table the key was found in - \\

import * as users_dal     from '@core/database/dal/users'
import * as unused_keys   from '@core/database/dal/unused_keys'
import * as projects      from '@core/database/dal/projects'
import { retry_read }     from '@core/database/retry_read'
import type { key_lookup_result } from '@/models/db'
import type { key_status }        from '@/models'
import type { script_row }        from '@core/database/dal/projects'

export type key_source = 'users' | 'unused_keys'

export interface resolved_key {
  source : key_source
  result : key_lookup_result
  user_id?: string             // - present when source='users' (post-claim or returning user) - \\
}

// - timing-flatten budget. ALL resolve_key calls return no sooner than this many ms regardless     - \\
// - of cache hit / miss / claim path so an attacker cannot use latency to learn whether a key       - \\
// - exists in the DB before having to send a fully-signed auth payload. 30ms covers the slow path   - \\
// - (Supabase round-trip + claim insert) on a healthy connection; faster paths get padded.          - \\
const __resolve_min_latency_ms = 30

/**
 * @description resolve a key for the auth flow.
 *   1. try users table (already-claimed)
 *   2. try unused_keys → if found and not expired, claim it (insert into users + delete from unused_keys)
 *   3. null if not found anywhere
 *
 *   the HWID arg is only consumed during claim from unused_keys (binds the HWID on first execution).
 *   for already-claimed users, HWID validation is the caller's responsibility.
 *
 *   script_pre lets a caller that ALREADY fetched the script row pass it through so we skip the
 *   internal script_by_id round-trip (dedupe). pass-through is by-value: undefined = not provided
 *   (fetch internally, preserves every existing caller), any other value (incl. null) = trust it.
 *
 * @param {string} key_value
 * @param {string} script_uuid
 * @param {string} hwid_for_claim - HWID hash to bind when claiming an unused key
 * @param {script_row | null} [script_pre] - pre-fetched script row to reuse (skips the internal lookup)
 * @returns {Promise<resolved_key | null>}
 */
export async function resolve_key(
  key_value      : string,
  script_uuid    : string,
  hwid_for_claim : string,
  script_pre?    : script_row | null,
): Promise<resolved_key | null> {

  // - timing floor: even a quick "key not found" returns no sooner than the slow-path budget so - \\
  // - an attacker cannot distinguish "key exists" vs "key absent" by latency alone.              - \\
  const __floor = new Promise<void>(r => setTimeout(r, __resolve_min_latency_ms))
  const __work  = __resolve_inner(key_value, script_uuid, hwid_for_claim, script_pre)
  const [__result] = await Promise.all([__work, __floor])
  return __result

}

async function __resolve_inner(
  key_value      : string,
  script_uuid    : string,
  hwid_for_claim : string,
  script_pre?    : script_row | null,
): Promise<resolved_key | null> {

  // - need script_row for project_id + script meta (name/version/dev_consoles/...). reuse the row - \\
  // - the caller already fetched when it passes one (DRY) — only `undefined` triggers the lookup. - \\
  // - retry_read self-heals a transient DB blip; the trailing .catch(()=>null) keeps the SAME contract - \\
  // - as before (a sustained failure still resolves to "not found"). genuine miss returns null without - \\
  // - throwing, so it never retries.                                                                    - \\
  const script = script_pre !== undefined ? script_pre : await retry_read('script_by_id', () => projects.script_by_id(script_uuid)).catch(() => null)
  if (!script) return null

  // - 1. existing user (already claimed) - \\
  const u = await retry_read('user_by_key', () => users_dal.user_by_key(script.project_id, key_value)).catch(() => null)
  if (u) {
    return {
      source : 'users',
      user_id: u.id,
      result : __from_user_row(u, script),
    }
  }

  // - 2. unused_keys → claim and move to users - \\
  const unclaimed = await retry_read('unused_get', () => unused_keys.unused_get(key_value, script.project_id)).catch(() => null)
  if (unclaimed) {

    // - check key expiry before claiming - \\
    const __now_s = Math.floor(Date.now() / 1000)
    if (unclaimed.key_expire != null && unclaimed.key_expire < __now_s) {
      // - report as expired but do NOT migrate; admin can compensate to revive - \\
      return {
        source : 'unused_keys',
        result : __from_unused_row(unclaimed, script, /* expired */ true),
      }
    }

    let claimed
    try {
      claimed = await users_dal.user_claim_key({
        project_id : unclaimed.project_id,
        script_id  : unclaimed.script_id,
        user_key   : unclaimed.key,
        fingerprint: hwid_for_claim,
        key_note   : unclaimed.key_note,
        key_expire : unclaimed.key_expire ?? null,
      })
    } catch (e) {
      console.log('[ - KEY_RESOLVER - ] claim failed:', (e as Error).message)
      // - the INSERT may have COMMITTED before the error surfaced, or a concurrent request claimed it  - \\
      // - first. re-read users by key once: if the row is there, the key IS claimed → return it instead - \\
      // - of false-kicking a valid key. NOT a retry of the INSERT (unique idx would 23505 on success).   - \\
      const __after = await retry_read('user_by_key:claim_recheck', () => users_dal.user_by_key(unclaimed.project_id, unclaimed.key)).catch(() => null)
      if (__after) {
        void unused_keys.unused_delete(unclaimed.key).catch(() => {})
        return { source: 'users', user_id: __after.id, result: __from_user_row(__after, script) }
      }
      return null
    }

    // - delete from unused_keys (best-effort; idempotent re-claim handled by user_by_key check above) - \\
    void unused_keys.unused_delete(unclaimed.key).catch(() => {})

    return {
      source : 'users',
      user_id: claimed.id,
      result : __from_user_row(claimed, script),
    }

  }

  return null

}

// !!! INTERNAL FORMATTERS !!! \\

interface __script_meta {
  name        : string
  version     : string
  dev_consoles: boolean
  fast_mode   : boolean
  heartbeat   : boolean
}

/**
 * @description build a key_lookup_result from a users row + script meta.
 *   maps the new status enum into the legacy enum the auth controllers consume:
 *     - banned                                       → 'banned'
 *     - frozen (frozen_at set)                       → 'frozen'   (paused key, blocked at auth)
 *     - key_expire in the past (non-null and < now)  → 'expired'
 *     - everything else (no_hwid/active/reset)       → 'active'
 *   frozen is checked BEFORE expired: a frozen key's key_expire may be past (froze near expiry) but
 *   it must report as frozen, not expired, so unfreeze can restore its remaining time.
 *   the time-based "expired" is computed here so every consumer (v8/auth_init,
 *   v3/keys/validate, future controllers) gets the same gate without re-implementing it.
 * @param {users_dal.user_row} u
 * @param {__script_meta}      s
 * @returns {key_lookup_result}
 */
function __from_user_row(u: users_dal.user_row, s: __script_meta): key_lookup_result {

  const __now_s = Math.floor(Date.now() / 1000)
  const __is_expired = u.key_expire != null && u.key_expire < __now_s
  const __is_frozen  = u.frozen_at != null

  const __mapped: key_status = (
    u.status === 'banned' ? 'banned' :
    __is_frozen           ? 'frozen' :
    __is_expired          ? 'expired' :
                            'active'
  ) as key_status

  return {
    id            : u.id,
    project_id    : u.project_id,
    label         : u.key_note ?? '',
    status        : __mapped,
    hwid          : u.fingerprint ?? null,
    discord_id    : u.discord_id ?? null,
    total_exec    : u.total_executions,
    key_expire    : u.key_expire ?? null,
    ban_reason    : u.ban_reason ?? null,
    ban_until     : u.ban_until  ?? null,
    script_name   : s.name,
    script_version: s.version,
    dev_consoles  : s.dev_consoles,
    fast_mode     : s.fast_mode,
    heartbeat     : s.heartbeat,
  }

}

/**
 * @description build a key_lookup_result from an unused_keys row + script meta.
 *   only used when a key is found unclaimed but expired — caller will reject on status='expired'.
 * @param {unused_keys.unused_key_row} k
 * @param {__script_meta}              s
 * @param {boolean}                    expired
 * @returns {key_lookup_result}
 */
function __from_unused_row(k: unused_keys.unused_key_row, s: __script_meta, expired: boolean): key_lookup_result {

  return {
    id            : `unused:${k.key}`,                    // - synthetic id; only surfaces in audit log - \\
    project_id    : k.project_id,
    label         : k.key_note,
    status        : (expired ? 'expired' : 'active') as key_status,
    hwid          : null,
    discord_id    : null,                                 // - unclaimed key: no bound discord yet - \\
    total_exec    : 0,
    key_expire    : k.key_expire ?? null,
    ban_reason    : null,
    ban_until     : null,
    script_name   : s.name,
    script_version: s.version,
    dev_consoles  : s.dev_consoles,
    fast_mode     : s.fast_mode,
    heartbeat     : s.heartbeat,
  }

}
