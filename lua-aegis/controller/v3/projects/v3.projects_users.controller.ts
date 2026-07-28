import { NextRequest, NextResponse }  from 'next/server'
import * as rate_limit                from '@core/security/rateLimit'
import * as middleware                from '@core/security/requestGuard'
import * as models                    from '@/models'
import { __rl_api_public }           from '@/lib/constants'
import * as projects                  from '@core/database/dal/projects'
import * as users_dal                 from '@core/database/dal/users'
import * as unused_keys               from '@core/database/dal/unused_keys'
import * as sessions_dal              from '@core/database/dal/sessions'
import * as roblox_places              from '@core/database/dal/roblox_places'
import { proj_users_cache_get,
         proj_users_cache_seed }      from '@core/cache/projects_users_cache'
import type { session_row }            from '@/models/db'
import type { proj_users_response,
              proj_user_entry,
              proj_user_status }      from '@/models'
import { require_workspace_permission } from '@core/security/workspace_access'
import { workspace_error_response }     from '@/controller/v3/workspaces/v3.workspace_helpers'
import * as execution_resets_dal        from '@core/database/dal/execution_resets'

// - cache payload shape · one entry per owned project, full unsliced entries[]. shared between the - \\
// - cache module + this controller. JSON-stringified for Redis storage.                              - \\
interface __cached_proj {
  uuid      : string
  proj_name : string
  proj_desc : string
  entries   : proj_user_entry[]
}

// - GET /api/v3/projects/users — dashboard listing of every whitelist row per project. - \\
// - merges two stores: claimed (users) AND pre-bound but unclaimed (unused_keys).      - \\

/**
 * @description map a claimed users row → dashboard entry.
 * @param {Awaited<ReturnType<typeof users_dal.users_by_project>>[number]} u
 * @returns {proj_user_entry}
 */
function __map_claimed(u: Awaited<ReturnType<typeof users_dal.users_by_project>>[number]): proj_user_entry {

  const __now_s    = Math.floor(Date.now() / 1000)
  const __banned   = u.status === 'banned' || (u.ban_until != null && u.ban_until > __now_s)
  // - resolution order matters: banned beats frozen beats expired beats no-HWID beats assigned. -\\
  // - frozen beats expired: a frozen key's key_expire may be past but it's paused, not expired.  -\\
  const __status   = ((): proj_user_status => {
    if (__banned)                                                    return 'banned'
    if (u.frozen_at != null)                                         return 'frozen'
    if (u.key_expire != null && u.key_expire < __now_s)              return 'expired'
    if (u.status === 'no_hwid' || u.status === 'reset' || !u.fingerprint) return 'no_hwid'
    return 'assigned'
  })()

  return {
    user_uuid           : u.id,
    user_discord_id     : u.discord_id       ?? '',
    user_dc_username    : u.discord_username ?? '',
    user_dc_av          : u.discord_avatar   ?? null,
    user_via_reward     : u.reward_id != null,
    user_key            : u.user_key,
    user_whitelisted_at : u.created_at ? Math.floor(new Date(u.created_at).getTime() / 1000) : null,
    last_reset          : u.last_reset ?? null,
    total_resets        : u.total_resets,
    status              : __status,
    key_expire          : u.key_expire ?? null,
    frozen_remaining_s  : u.frozen_remaining_s ?? null,
    total_exec          : u.total_executions,
    whitelist_note      : u.note ?? u.key_note ?? '',
    banned              : __banned,
    ban_reason          : u.ban_reason ?? null,
    ban_expire          : u.ban_until ?? null,
    last_seen_at        : u.last_seen_at  ?? null,
    last_executor       : u.last_executor ?? null,
    last_place_id       : u.last_place_id ?? null,
    last_place_name     : null,                  // - filled in by the caller via roblox_places.resolve_place_names() - \\
    total_roblox_accounts: 0,                    // - filled in by the caller from u.roblox_uids.length - \\
    instance            : [],
    accounts            : [],
  }

}

/**
 * @description map an unclaimed unused_keys row → dashboard entry. unclaimed by definition = no
 *   HWID bound yet, so status is `no_hwid` unless the key has already passed its expiry.
 * @param {Awaited<ReturnType<typeof unused_keys.unused_by_project>>[number]} k
 * @returns {proj_user_entry}
 */
function __map_unclaimed(k: Awaited<ReturnType<typeof unused_keys.unused_by_project>>[number]): proj_user_entry {

  const __now_s  = Math.floor(Date.now() / 1000)
  const __status: proj_user_status = (k.key_expire != null && k.key_expire < __now_s) ? 'expired' : 'no_hwid'

  return {
    user_uuid           : k.key,
    user_discord_id     : '',
    user_dc_username    : '',
    user_dc_av          : null,
    user_via_reward     : false,
    user_key            : k.key,
    user_whitelisted_at : k.created_at ? Math.floor(new Date(k.created_at).getTime() / 1000) : null,
    last_reset          : null,
    total_resets        : 0,
    status              : __status,
    key_expire          : k.key_expire ?? null,
    frozen_remaining_s  : null,
    total_exec          : 0,
    whitelist_note      : k.key_note ?? '',
    banned              : false,
    ban_reason          : null,
    ban_expire          : null,
    last_seen_at        : null,
    last_executor       : null,
    last_place_id       : null,
    last_place_name     : null,
    total_roblox_accounts: 0,
    instance            : [],
    accounts            : [],
  }

}

/**
 * @description parse `?from=START-END` (1-indexed, inclusive). returns null when absent or invalid.
 * @param {string | null} raw
 * @returns {{ start: number; end: number } | null}
 */
function __parse_from(raw: string | null): { start: number; end: number } | null {

  if (!raw) return null
  const m = raw.match(/^(\d+)-(\d+)$/)
  if (!m) return null
  const start = parseInt(m[1], 10)
  const end   = parseInt(m[2], 10)
  if (start < 1 || end < start) return null
  return { start, end }

}

/**
 * @description GET /api/v3/projects/users — return all projects with their whitelisted users
 *   for the authed account. merges claimed users + truly unclaimed keys (no discord binding).
 *   supports `?from=START-END` (1-indexed) to slice each project's user list — used when a project
 *   has many users and the dashboard wants server-side pagination.
 *   `?project=UUID` (optional) scopes the response to a single project.
 * @param {NextRequest} req
 * @returns {NextResponse} 200 proj_users_response | 401 | 429
 */
export async function handle_projects_users(req: NextRequest): Promise<NextResponse> {

  const ip   = middleware.get_client_ip(req)
  const rl   = rate_limit.check_rate_limit(`proj_users:${ip}`, __rl_api_public.window_ms, __rl_api_public.max)
  const hdrs = rate_limit.rate_limit_headers(__rl_api_public.max, rl.remaining, rl.reset_ms)

  if (!rl.allowed) {
    return NextResponse.json(
      models.err_response('Rate limit exceeded', 'RATE_LIMIT'),
      { status: 429, headers: hdrs },
    )
  }

  let context
  try {
    context = await require_workspace_permission(req, 'users_view')
  } catch (error) {
    return workspace_error_response(error, hdrs)
  }
  const owner_id = context.owner_id

  // - parse query params - \\
  const url             = new URL(req.url)
  const __from          = __parse_from(url.searchParams.get('from'))
  const __project_scope = url.searchParams.get('project')
  const __search_raw    = (url.searchParams.get('_search') ?? '').replace(/^"|"$/g, '').trim().toLowerCase()
  const __search        = __search_raw.length >= 2 ? __search_raw : null
  if (__project_scope && context.scope_type === 'projects' && !context.project_ids.includes(__project_scope)) {
    return NextResponse.json(models.err_response('Project not found', 'NOT_FOUND'), { status: 404, headers: hdrs })
  }

  // - cache only when listing ALL projects for the owner. scoped (?project=UUID) calls keep their - \\
  // - existing fast path (filter rows before enrichment) since they're cheaper anyway.            - \\
  const __can_cache = !__project_scope && context.scope_type === 'account'

  let __full_projects: __cached_proj[] | null = null

  // !!! cache lookup — single SET key per owner serves every ?from range !!! \\
  if (__can_cache) {
    const __cached = await proj_users_cache_get(owner_id)
    if (__cached) __full_projects = __cached as __cached_proj[]
  }

  // !!! cache miss · build the full unsliced array from PG + place-name cache + sessions !!! \\
  if (!__full_projects) {

    let rows: Awaited<ReturnType<typeof projects.projects_by_owner>>
    try {
      rows = (await projects.projects_by_owner(owner_id))
        .filter(row => context.scope_type === 'account' || context.project_ids.includes(row.id))
    } catch {
      return NextResponse.json(
        models.err_response('Internal server error', 'INTERNAL'),
        { status: 500, headers: hdrs },
      )
    }

    if (__project_scope) rows = rows.filter(r => r.id === __project_scope)

    // - join users + unused_keys per project in parallel - \\
    __full_projects = await Promise.all(rows.map(async (row): Promise<__cached_proj> => {

      // - pass __search down to DAL so the DB filters across ALL rows. without this, PostgREST caps    - \\
      // - the response at ~1000 rows + we'd filter in-memory after truncation — users beyond the cap   - \\
      // - (especially the `last_seen_at IS NULL` tail) would never match search. _search applies only   - \\
      // - on project-scoped queries (?project= set); unscoped owner-wide listing keeps the cache path.   - \\
      const [claimed_rows, unclaimed_rows] = await Promise.all([
        users_dal.users_by_project(row.id, 100_000, 0, __project_scope ? __search : null).catch(() => []),
        unused_keys.unused_by_project(row.id).catch(() => []),
      ])

      // - active sessions for the whole project in ONE project-scoped query (NOT a giant            - \\
      // - .in(user_ids) — that blew the request-URL limit on large projects and silently returned   - \\
      // - zero, killing every active-session badge). roblox account counts come straight off the     - \\
      // - already-fetched users row (roblox_uids) — no second query needed.                          - \\
      const __sessions_by_user = await sessions_dal
        .sessions_active_by_project_id(row.id)
        .catch(() => new Map<string, session_row[]>())

      // - bulk-resolve every distinct last_place_id (users.last_place_id + each session's place_id). - \\
      // - one batched call hits the cache; misses go to Roblox API in parallel and get cached for 7d. - \\
      const __place_id_set = new Set<string>()
      for (const u of claimed_rows) {
        if (typeof u.last_place_id === 'string' && u.last_place_id.length > 0) __place_id_set.add(u.last_place_id)
      }
      for (const sess_list of __sessions_by_user.values()) {
        for (const s of sess_list) {
          if (typeof s.place_id === 'string' && s.place_id.length > 0) __place_id_set.add(s.place_id)
        }
      }
      const __place_names = __place_id_set.size > 0
        ? await roblox_places.resolve_place_names(Array.from(__place_id_set)).catch(() => new Map<string, string>())
        : new Map<string, string>()

      const __claimed_keys = new Set(claimed_rows.map(u => u.user_key))
      const __effective_counts = await execution_resets_dal.execution_effective_user_counts(claimed_rows)
      const __all_entries: proj_user_entry[] = [
        ...claimed_rows.map(u => {
          const __entry = __map_claimed(u)
          __entry.total_exec = __effective_counts.get(u.id) ?? 0
          const __live  = __sessions_by_user.get(u.id) ?? []
          __entry.instance = __live.map(s => ({
            i_uuid   : s.session_id,
            place    : s.place_id ?? '',
            script   : s.script_id ?? '',
            exec_time: Math.floor(new Date(s.created_at).getTime() / 1000),
          }))
          if (__entry.last_place_id) {
            __entry.last_place_name = __place_names.get(__entry.last_place_id) ?? null
          }
          __entry.total_roblox_accounts = u.roblox_uids?.length ?? 0
          return __entry
        }),
        ...unclaimed_rows
          .filter(k => !__claimed_keys.has(k.key))
          .map(__map_unclaimed),
      ]

      return {
        uuid     : row.id,
        proj_name: row.name,
        proj_desc: row.description ?? '',
        entries  : __all_entries,
      }

    }))

    // !!! seed cache only for unscoped (full owner-wide) responses · 60s TTL via cache module !!! \\
    if (__can_cache) {
      await proj_users_cache_seed(owner_id, __full_projects)
    }

  }

  // !!! slice + scope filter post-cache so all ?from ranges + ?project values share the same key !!! \\
  const __scoped = __project_scope
    ? __full_projects.filter(p => p.uuid === __project_scope)
    : __full_projects

  const __projects = __scoped.map(p => {
    // - server-side search: filter entries BEFORE slicing so `total` reflects the filtered count - \\
    // - and pagination stays consistent. matches against discord_id, discord_username, user_key,  - \\
    // - and whitelist_note. min 2 chars to avoid returning everything on single-char typos.       - \\
    const __filtered = __search
      ? p.entries.filter(e =>
          e.user_discord_id.toLowerCase().includes(__search) ||
          (e.user_dc_username ?? '').toLowerCase().includes(__search) ||
          e.user_key.toLowerCase().includes(__search) ||
          (e.whitelist_note ?? '').toLowerCase().includes(__search))
      : p.entries
    return {
      uuid     : p.uuid,
      proj_name: p.proj_name,
      proj_desc: p.proj_desc,
      prod_usrs: __from ? __filtered.slice(__from.start - 1, __from.end) : __filtered,
      total    : __filtered.length,
    }
  })

  const response: proj_users_response = {
    proj: __projects,
  }

  return NextResponse.json(
    models.ok_response(response),
    { headers: hdrs },
  )

}
