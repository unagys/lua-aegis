import { get_supabase }                        from '@core/database/supabase'
import { decrypt_webhook }                     from '@core/crypto/webhook_cipher'
import type { project_row,
              project_settings,
              script_row,
              project_with_scripts }           from '@/models/db'
import { __default_settings }                 from '@/models/db'
import {
  script_cache_get,
  script_cache_seed,
  script_cache_invalidate,
} from '@core/cache/script_cache'
import {
  project_settings_cache_get,
  project_settings_cache_seed,
  project_settings_cache_invalidate,
} from '@core/cache/project_settings_cache'

// - projects + scripts DAL - \\
// -                                                                                              - \\
// - Round 8 (item 2): `script_by_id` is Redis-cached (1h TTL). Every script mutation must         - \\
// - invalidate via `script_cache_invalidate(id)` — wired into script_create / update / delete /   - \\
// - set_status / set_scheduled_restart / clear_scheduled_restart / set_wrap_artifacts / set_      - \\
// - obfuscated_artifacts. Egress saving: ~6 GB/month at 100K sessions/day.                         - \\

export type { project_row, project_settings, script_row, project_with_scripts }

/**
 * @description list all projects for an account with their scripts
 * @param {string} owner_id
 * @returns {Promise<project_with_scripts[]>}
 */
export async function projects_by_owner(owner_id: string): Promise<project_with_scripts[]> {

  const { data, error } = await get_supabase()
    .from('projects')
    .select('*, scripts(*)')
    .eq('owner_id', owner_id)
    .order('created_at', { ascending: true })

  if (error) throw error
  return (data ?? []) as project_with_scripts[]

}

/**
 * @description get a single project by UUID (must belong to owner)
 * @param {string} id
 * @param {string} owner_id
 * @returns {Promise<project_with_scripts | null>}
 */
export async function project_by_id(
  id      : string,
  owner_id: string,
): Promise<project_with_scripts | null> {

  const { data, error } = await get_supabase()
    .from('projects')
    .select('*, scripts(*)')
    .eq('id', id)
    .eq('owner_id', owner_id)
    .maybeSingle()

  if (error) throw error
  return data as project_with_scripts | null

}

/**
 * @description settings-only fetch by project_id — no owner check. ONLY callable from server-trusted
 *   contexts (v9/v8 auth controllers) where the caller already proved authorization via key_resolve.
 *   merges with __default_settings so callers can rely on every field being present even when the
 *   row's JSONB has not been backfilled.
 * @param {string} project_id
 * @returns {Promise<project_settings>}
 */
export async function project_settings_by_id(project_id: string): Promise<project_settings> {

  // - Redis-first: hot path on every /api/v9/auth_init + /auth_start. invalidated by project_update. - \\
  const cached = await project_settings_cache_get(project_id)
  if (cached) return cached

  const { data, error } = await get_supabase()
    .from('projects')
    .select('settings')
    .eq('id', project_id)
    .maybeSingle()

  if (error) throw error
  const __raw      = (data as { settings?: Partial<project_settings> } | null)?.settings ?? {}
  const __settings = { ...__default_settings, ...__raw }
  await project_settings_cache_seed(project_id, __settings)
  return __settings

}

/**
 * @description server-trusted store context for a project — owner_id + merged settings, NO owner check.
 *   backs the public storefront + webhook paths (which prove authorization via the HMAC signature, not
 *   a cookie). mirrors project_settings_by_id / project_exec_logs_wh (owner-less internal reads).
 * @param {string} project_id
 * @returns {Promise<{ owner_id: string; settings: project_settings } | null>}
 */
export async function project_store_context(project_id: string): Promise<{ owner_id: string; settings: project_settings } | null> {

  const { data, error } = await get_supabase()
    .from('projects')
    .select('owner_id, settings')
    .eq('id', project_id)
    .maybeSingle()

  if (error || !data) return null
  const __raw = (data as { settings?: Partial<project_settings> }).settings ?? {}
  return {
    owner_id: (data as { owner_id: string }).owner_id,
    settings: { ...__default_settings, ...__raw },
  }

}

/**
 * @description count active (non-deleted) projects owned by the account. used by plan-limit gates
 *   in /projects POST to enforce the per-plan cap (PLAN_LIMITS[plan].projects). count-only query —
 *   PostgREST `head: true` + count: 'exact' fetches the row count without payload bytes.
 * @param {string} owner_id
 * @returns {Promise<number>}
 */
export async function projects_count_by_owner(owner_id: string): Promise<number> {

  const { count, error } = await get_supabase()
    .from('projects')
    .select('id', { count: 'exact', head: true })
    .eq('owner_id', owner_id)

  if (error) throw error
  return count ?? 0

}

/**
 * @description count active scripts owned by the account (across all its projects). joins via
 *   project_id → projects.owner_id. used by plan-limit gates in scripts POST to enforce
 *   PLAN_LIMITS[plan].scripts. only `status='active'` rows count toward the cap so a soft-
 *   deactivated script doesn't consume a slot.
 * @param {string} owner_id
 * @returns {Promise<number>}
 */
export async function scripts_active_count_by_owner(owner_id: string): Promise<number> {

  // - inner-join filter: PostgREST `projects!inner(owner_id).eq.<owner_id>` keeps only scripts whose - \\
  // - parent project's owner matches. cheaper than two round-trips (list project ids → IN-filter).    - \\
  const { count, error } = await get_supabase()
    .from('scripts')
    .select('id, projects!inner(owner_id)', { count: 'exact', head: true })
    .eq('status', 'active')
    .eq('projects.owner_id', owner_id)

  if (error) throw error
  return count ?? 0

}

/**
 * @description create a new project with optional initial settings
 * @param {{ owner_id, name, description, settings? }} params
 * @returns {Promise<project_row>}
 */
export async function project_create(params: {
  owner_id   : string
  name       : string
  description: string | null
  settings  ?: Partial<project_settings>
}): Promise<project_row> {

  const { owner_id, name, description, settings } = params

  const { data, error } = await get_supabase()
    .from('projects')
    .insert({
      owner_id,
      name,
      description,
      settings: { ...__default_settings, ...(settings ?? {}) },
    })
    .select()
    .single()

  if (error) throw error
  return data

}

/**
 * @description update project fields (name, description, settings)
 * @param {string} id
 * @param {string} owner_id
 * @param {{ name?, description?, settings? }} patch
 * @returns {Promise<void>}
 */
export async function project_update(
  id      : string,
  owner_id: string,
  patch   : { name?: string; description?: string | null; settings?: project_settings },
): Promise<void> {

  const { error } = await get_supabase()
    .from('projects')
    .update(patch)
    .eq('id', id)
    .eq('owner_id', owner_id)

  if (error) throw error

  // - settings may have changed → evict the cached copy so /auth_init + /auth_start read fresh. - \\
  // - project_update is the ONLY writer of projects.settings, so this is the single invalidation - \\
  // - point the cache relies on.                                                                  - \\
  if (patch.settings !== undefined) await project_settings_cache_invalidate(id)

}

/**
 * @description create a new script in a project. weave_local_uw is omitted from the insert — it has a
 *   DB DEFAULT (false) and is set later by obfuscate_and_store when the blob is woven with the flag on.
 * @param {Omit<script_row, 'id' | 'created_at' | 'updated_at' | 'weave_local_uw'>} params
 * @returns {Promise<script_row>}
 */
export async function script_create(
  params: Omit<script_row, 'id' | 'created_at' | 'updated_at' | 'weave_local_uw'>,
): Promise<script_row> {

  const { data, error } = await get_supabase()
    .from('scripts')
    .insert(params)
    .select()
    .single()

  if (error) throw error
  return data

}

/**
 * @description delete a script by id — cascades dependent rows then removes the script.
 *   every dependent delete is scoped by BOTH script_id AND project_id; without that scoping,
 *   a caller controlling project_id but passing a victim's script_id would wipe the victim
 *   project's `users` / `unused_keys` / `activity` rows (cross-tenant data wipe). we also
 *   pre-flight that (script_id, project_id) actually exists so an attacker can't trigger
 *   dependent deletes against a script they don't own even if the row counts happen to be 0.
 * @param {string} script_id
 * @param {string} project_id
 * @returns {Promise<void>}
 */
export async function script_delete(
  script_id : string,
  project_id: string,
): Promise<void> {

  const sb = get_supabase()

  // - tenant pre-flight: confirm the script row actually belongs to this project. - \\
  const { data: __existing, error: __exist_err } = await sb
    .from('scripts')
    .select('id')
    .eq('id',         script_id)
    .eq('project_id', project_id)
    .maybeSingle()

  if (__exist_err) throw __exist_err
  if (!__existing) return

  // - clear FK-referencing rows first — every delete must be doubly-scoped (script_id AND     - \\
  // - project_id) so a row whose script_id collides with another project can never be touched. - \\
  const dep_results = await Promise.all([
    sb.from('activity')    .delete().eq('script_id', script_id).eq('project_id', project_id),
    sb.from('users')       .delete().eq('script_id', script_id).eq('project_id', project_id),
    sb.from('unused_keys') .delete().eq('script_id', script_id).eq('project_id', project_id),
  ])

  for (const { error } of dep_results) {
    if (error) throw error
  }

  const { error } = await sb
    .from('scripts')
    .delete()
    .eq('id',         script_id)
    .eq('project_id', project_id)

  if (error) throw error

  // - invalidate cache so /auth_init can't keep serving a deleted script row. - \\
  await script_cache_invalidate(script_id)

}

/**
 * @description set script active/inactive status
 * @param {string} script_id
 * @param {string} project_id
 * @param {'active' | 'inactive'} status
 * @returns {Promise<script_row>}
 */
export async function script_set_status(
  script_id : string,
  project_id: string,
  status    : 'active' | 'inactive',
): Promise<script_row> {

  const { data, error } = await get_supabase()
    .from('scripts')
    .update({ status })
    .eq('id', script_id)
    .eq('project_id', project_id)
    .select()
    .single()

  if (error) throw error
  // - invalidate + reseed so /auth_init can pick up new status immediately. - \\
  await script_cache_invalidate(script_id)
  await script_cache_seed(data)
  return data

}

/**
 * @description increment script version counter (0000 → 0001) and apply any patch fields
 * @param {string} script_id
 * @param {string} project_id
 * @param {Partial<Pick<script_row,'name'|'ffa_mode'|'dev_consoles'|'heartbeat'|'fast_mode'>>} patch
 * @returns {Promise<script_row>}
 */
export async function script_update(
  script_id : string,
  project_id: string,
  patch     : Partial<Pick<script_row, 'name' | 'ffa_mode' | 'dev_consoles' | 'heartbeat' | 'fast_mode' | 'preinit_code'>>,
): Promise<script_row> {

  // - fetch current version to increment - \\
  const { data: cur, error: cur_err } = await get_supabase()
    .from('scripts')
    .select('version')
    .eq('id', script_id)
    .eq('project_id', project_id)
    .single()

  if (cur_err) throw cur_err

  const next_ver = String(parseInt(cur.version, 10) + 1).padStart(4, '0')

  const { data, error } = await get_supabase()
    .from('scripts')
    .update({ ...patch, version: next_ver })
    .eq('id', script_id)
    .eq('project_id', project_id)
    .select()
    .single()

  if (error) throw error
  // - invalidate + reseed so loader picks up new version + settings immediately. - \\
  await script_cache_invalidate(script_id)
  await script_cache_seed(data)
  return data

}

/**
 * @description get exec_logs_wh for a project by ID — no owner check, internal v8 runtime use only
 * @param {string} project_id
 * @returns {Promise<string | null>}
 */
export async function project_exec_logs_wh(project_id: string): Promise<string | null> {

  const { data, error } = await get_supabase()
    .from('projects')
    .select('settings')
    .eq('id', project_id)
    .maybeSingle()

  if (error || !data) return null
  return decrypt_webhook((data.settings as Record<string, unknown>)?.exec_logs_wh as string | null | undefined)

}

/**
 * @description get alert_logs_wh for a project by ID — no owner check, internal runtime use only.
 *   backs the HWID-reset (deferred) and tampering-detected alert webhooks. mirrors the exec helper.
 * @param {string} project_id
 * @returns {Promise<string | null>}
 */
export async function project_alert_logs_wh(project_id: string): Promise<string | null> {

  const { data, error } = await get_supabase()
    .from('projects')
    .select('settings')
    .eq('id', project_id)
    .maybeSingle()

  if (error || !data) return null
  return decrypt_webhook((data.settings as Record<string, unknown>)?.alert_logs_wh as string | null | undefined)

}

/**
 * @description delete a project and all its dependent data (scripts, keys, activity, sessions, users, analytics)
 * @param {string} project_id
 * @param {string} owner_id
 * @returns {Promise<void>}
 */
export async function project_delete(
  project_id: string,
  owner_id  : string,
): Promise<void> {

  const sb = get_supabase()

  // - confirm ownership before any deletion - \\
  const { data: row, error: row_err } = await sb
    .from('projects')
    .select('id')
    .eq('id',       project_id)
    .eq('owner_id', owner_id)
    .maybeSingle()

  if (row_err) throw row_err
  if (!row)    return

  // - capture script_ids BEFORE delete so we can invalidate Redis cache after the cascade. - \\
  const { data: __script_ids } = await sb
    .from('scripts')
    .select('id')
    .eq('project_id', project_id)
  const __scripts_to_invalidate = (__script_ids ?? []).map(s => (s as { id: string }).id)

  // - delete dependents that reference project_id directly - \\
  const direct = await Promise.all([
    sb.from('activity')    .delete().eq('project_id', project_id),
    sb.from('unused_keys') .delete().eq('project_id', project_id),
    sb.from('sessions')    .delete().eq('project_id', project_id),
    sb.from('analytics')   .delete().eq('project_id', project_id),
    sb.from('users')       .delete().eq('project_id', project_id),
  ])

  for (const { error } of direct) {
    if (error) throw error
  }

  // - delete scripts then the project row - \\
  const { error: scripts_err } = await sb
    .from('scripts')
    .delete()
    .eq('project_id', project_id)

  if (scripts_err) throw scripts_err

  // - invalidate Redis cache for every deleted script id. - \\
  for (const id of __scripts_to_invalidate) {
    await script_cache_invalidate(id)
  }

  const { error: proj_err } = await sb
    .from('projects')
    .delete()
    .eq('id',       project_id)
    .eq('owner_id', owner_id)

  if (proj_err) throw proj_err

  // - drop the cached settings for the now-deleted project so a stale entry can't linger its TTL. - \\
  await project_settings_cache_invalidate(project_id)

}

/**
 * @description persist wrap artifacts after a successful upload + wrap_script_static + validate.
 *   called from the create + update controllers after both raw and wrapped have been uploaded to R2.
 *
 *   ATOMICITY: this also nulls obfuscated_file_path / obfuscated_file_size so the delivery path
 *   does not serve stale luraph output (which corresponds to the OLD wrapped code) during the
 *   re-obfuscation window. once the background job completes, obfuscated_file_path is populated
 *   again. on a fresh create the columns are already null so the side effect is a no-op there.
 *
 *   TENANT FILTER: project_id is REQUIRED and added to the WHERE clause. without it a caller
 *   forwarding a user-supplied script_id (from /api/v3/projects/<MY_PROJECT>/scripts/<VICTIM>)
 *   would write the victim's `wrapped_file_path` to attacker-controlled R2 — hijacking every
 *   future loader run for that victim script.
 *
 * @param {string} script_id
 * @param {string} project_id
 * @param {object} patch - file_path, file_size_bytes, checksum, wrapped_file_path,
 *   wrapped_file_size, wrapped_checksum, injection_id
 * @returns {Promise<script_row>} updated row
 */
export async function script_set_wrap_artifacts(
  script_id : string,
  project_id: string,
  patch     : {
    file_path        : string
    file_size_bytes  : number
    checksum         : string | null
    wrapped_file_path: string
    wrapped_file_size: number
    wrapped_checksum : string
    injection_id     : string
  },
): Promise<script_row> {

  const { data, error } = await get_supabase()
    .from('scripts')
    .update({
      ...patch,
      obfuscated_file_path: null,
      obfuscated_file_size: null,
      // - reset format tags too: a re-wrap invalidates the old obfuscated artifact, so until the   - \\
      // - obfuscation step re-runs the script is treated as legacy (format 1, no inner key, un-woven). - \\
      obf_format          : 1,
      obf_build           : null,
      obf_weave           : false,
      weave_id            : null,
      // - reset the local-uw flag too: a re-wrap invalidates the woven blob, so the row is un-woven    - \\
      // - until obfuscate_and_store re-sets it. harmless either way (/start gates on obf_weave && this), - \\
      // - but keeps the row consistent if the following obfuscation step fails.                          - \\
      weave_local_uw      : false,
    })
    .eq('id',         script_id)
    .eq('project_id', project_id)
    .select()
    .single()

  if (error) throw error
  // - critical: new wrapped artifacts = OLD obfuscated nulled. cache MUST be flushed so loader     - \\
  // - doesn't serve stale obfuscated_file_path that no longer corresponds to current wrapped code. - \\
  await script_cache_invalidate(script_id)
  await script_cache_seed(data as script_row)
  return data as script_row

}

/**
 * @description persist obfuscated artifacts after a successful luraph obfuscation. called from the
 *   create + update controllers (and backfill) after the obfuscated blob has been uploaded to R2.
 *   independent from script_set_wrap_artifacts so a luraph failure does not roll back the wrap.
 *   TENANT FILTER: project_id REQUIRED — see script_set_wrap_artifacts for rationale.
 *   obf_format + obf_build are written ATOMICALLY in the same statement as the path, so the server
 *   never derives the inner key IK from a build tag that doesn't match the CORE blob in R2 (a split
 *   write would brick every session on the script). format-1 callers omit them → row stays legacy.
 * @param {string} script_id
 * @param {string} project_id
 * @param {object} patch - obfuscated_file_path, obfuscated_file_size, [obf_format], [obf_build]
 * @param {object} [guard] - optional compare-and-swap guard for the current artifact path
 * @returns {Promise<script_row>} updated row
 */
export async function script_set_obfuscated_artifacts(
  script_id : string,
  project_id: string,
  patch     : {
    obfuscated_file_path: string
    obfuscated_file_size: number
    obf_format         ?: number
    obf_build          ?: string | null
    obf_weave          ?: boolean
    weave_id           ?: string | null
    weave_local_uw     ?: boolean
    injection_id       ?: string
  },
  guard?: { expected_obfuscated_file_path: string },
): Promise<script_row> {

  let __query = get_supabase()
    .from('scripts')
    .update(patch)
    .eq('id',         script_id)
    .eq('project_id', project_id)

  if (guard) {
    __query = __query.eq('obfuscated_file_path', guard.expected_obfuscated_file_path)
  }

  const { data, error } = await __query
    .select()
    .single()

  if (error) throw error
  // - obfuscated artifacts changed; cache MUST reflect new path or loader serves stale R2 blob. - \\
  await script_cache_invalidate(script_id)
  await script_cache_seed(data as script_row)
  return data as script_row

}

/**
 * @description get a single script by UUID only (no ownership check — used by v8 runtime)
 * @param {string} id - script UUID
 * @returns {Promise<script_row | null>}
 */
export async function script_by_id(id: string): Promise<script_row | null> {

  // - Redis-first: hot path on every /api/v9/auth_init + /v9/script_serve. - \\
  const cached = await script_cache_get(id)
  if (cached) return cached

  const { data, error } = await get_supabase()
    .from('scripts')
    .select('*')
    .eq('id', id)
    .maybeSingle()

  if (error) throw error
  const row = (data as script_row | null) ?? null
  if (row) await script_cache_seed(row)
  return row

}

/**
 * @description set the script-wide scheduled restart (timestamp + kick_message key). per-session
 *   metadata.kick_at is still written by the controller for runtime enforcement, but this row is
 *   the durable source of truth — survives even when there are zero active sessions, so newly-
 *   joined sessions could be opted in later, and the dashboard always knows what's pending.
 * @param {string} script_id
 * @param {string} project_id - tenant scope guard
 * @param {number} at - unix seconds (must be in the future; caller validates)
 * @param {string} key - kick_message key the loader resolves (e.g. 'script_restarted')
 * @returns {Promise<boolean>} true when the row was found and updated
 */
export async function script_set_scheduled_restart(

  script_id : string,
  project_id: string,
  at        : number,
  key       : string,

): Promise<boolean> {

  const { data, error } = await get_supabase()
    .from('scripts')
    .update({ scheduled_restart_at: at, scheduled_restart_key: key })
    .eq('id',         script_id)
    .eq('project_id', project_id)
    .select('id')
    .maybeSingle()

  if (error) throw error
  // - schedule fields changed; invalidate so the next /auth_init reads fresh restart timing. - \\
  if (data) await script_cache_invalidate(script_id)
  return !!data

}

/**
 * @description clear the script-wide scheduled restart. called when an immediate restart fires
 *   (which supersedes any pending schedule) or when the owner cancels a pending schedule.
 * @param {string} script_id
 * @param {string} project_id
 * @returns {Promise<void>}
 */
export async function script_clear_scheduled_restart(

  script_id : string,
  project_id: string,

): Promise<void> {

  const { error } = await get_supabase()
    .from('scripts')
    .update({ scheduled_restart_at: null, scheduled_restart_key: null })
    .eq('id',         script_id)
    .eq('project_id', project_id)

  if (error) throw error
  // - schedule cleared; invalidate cache so loader stops seeing the canceled restart. - \\
  await script_cache_invalidate(script_id)

}

/**
 * @description read the script-wide pending scheduled restart. returns null when none is set OR
 *   when the stored timestamp has already elapsed (treated as stale; cron / next schedule will
 *   overwrite). dashboard reads this directly — no session scan required.
 * @param {string} script_id
 * @param {string} project_id
 * @returns {Promise<{ at: number; key: string | null } | null>}
 */
export async function script_get_scheduled_restart(

  script_id : string,
  project_id: string,

): Promise<{ at: number; key: string | null } | null> {

  const { data, error } = await get_supabase()
    .from('scripts')
    .select('scheduled_restart_at, scheduled_restart_key')
    .eq('id',         script_id)
    .eq('project_id', project_id)
    .maybeSingle()

  if (error) return null
  if (!data || data.scheduled_restart_at == null) return null

  const __now = Math.floor(Date.now() / 1000)
  if (data.scheduled_restart_at <= __now) return null

  return { at: data.scheduled_restart_at, key: data.scheduled_restart_key as string | null }

}

/**
 * @description atomic +1 on scripts.total_executions. backs the LGS_ScriptExecutions loader macro.
 *   non-fatal: swallows errors so a counter write never blocks auth_start.
 * @param {string} script_id
 * @returns {Promise<void>}
 */
export async function script_increment_total_executions(script_id: string): Promise<void> {

  const { error } = await get_supabase().rpc('script_increment_total_executions', { p_script_id: script_id })
  if (error) console.log('[ - PROJECTS DAL - ] script_increment_total_executions failed:', error.message, '| sid:', script_id)

}
