import { NextRequest, NextResponse }    from 'next/server'
import { z }                            from 'zod'
import * as rate_limit                  from '@core/security/rateLimit'
import * as middleware                  from '@core/security/requestGuard'
import * as models                      from '@/models'
import * as audit                       from '@core/logger/audit'
import * as projects                    from '@core/database/dal/projects'
import * as unused_keys                 from '@core/database/dal/unused_keys'
import * as users_dal                   from '@core/database/dal/users'
import * as sessions_dal                from '@core/database/dal/sessions'
import * as active_session_policy       from '@core/security/active_session_policy'
import * as active_session_terminal     from '@core/security/active_session_terminal'
import * as plan_enforcement            from '@core/security/plan_enforcement'
import { accept_either_auth }           from '@core/security/accept_either_auth'
import type { user_row,
              unused_key_row }          from '@/models/db'
import { __rl_api_public,
         __key_pattern,
         __key_length,
         __key_alphabet,
         __unused_keys_per_account_cap } from '@/lib/constants'
import { require_project_permission }   from '@core/security/workspace_access'
import { workspace_error_response }     from '@/controller/v3/workspaces/v3.workspace_helpers'

// !!! SHARED HELPERS !!! \\

const __max_bulk   = 1000
const __max_import = 50_000

async function __dispatch_frozen_user_sweeps(

  project_id: string,
  user_ids  : string[] | null,

): Promise<void> {

  try {
    if (active_session_policy.get_active_session_policy_mode() !== 'on') {
      if (user_ids == null) {
        await sessions_dal.sessions_force_expire_by_project(project_id)
      } else {
        await sessions_dal.sessions_force_expire_by_users(user_ids, project_id)
      }
      return
    }
    const [__targets] = await Promise.all([
      user_ids == null
        ? sessions_dal.sessions_policy_targets_claimed_by_project(project_id)
        : sessions_dal.sessions_policy_targets_by_users(user_ids, project_id),
      user_ids == null
        ? sessions_dal.sessions_force_expire_by_project(project_id, 'v8')
        : sessions_dal.sessions_force_expire_by_users(user_ids, project_id, 'v8'),
    ])
    await active_session_terminal.dispatch_active_session_terminal({
      project_id,
      policy : active_session_policy.administrative_active_session_policy('user_frozen'),
      targets: __targets,
    })
  } catch (error) {
    console.log('[ - FREEZE - ] active-session sweep failed:', (error as Error).message)
    audit.audit_log({
      event   : 'anomaly.detected',
      metadata: {
        result    : 'user_freeze_active_session_sweep_failed',
        project_id,
        scope     : user_ids == null ? 'all' : 'selected',
      },
    })
  }

}

/**
 * @description generate a fresh 32-char mixed-case license key
 * @returns {string}
 */
function gen_key(): string {

  const arr = crypto.getRandomValues(new Uint8Array(__key_length))
  return Array.from(arr).map(b => __key_alphabet[b % __key_alphabet.length]).join('')

}

interface __auth_ctx {
  ok       : true
  owner_id : string
  project  : projects.project_with_scripts
  hdrs     : Record<string, string>
}

interface __auth_err {
  ok      : false
  response: NextResponse
}

/**
 * @description shared rate-limit + session + ownership gate for project-scoped admin routes
 * @param {NextRequest} req
 * @param {string} project_uuid
 * @param {string} bucket
 * @returns {Promise<__auth_ctx | __auth_err>}
 */
async function __gate(
  req         : NextRequest,
  project_uuid: string,
  bucket      : string,
): Promise<__auth_ctx | __auth_err> {

  const ip   = middleware.get_client_ip(req)
  const rl   = rate_limit.check_rate_limit(`${bucket}:${ip}`, __rl_api_public.window_ms, __rl_api_public.max)
  const hdrs = rate_limit.rate_limit_headers(__rl_api_public.max, rl.remaining, rl.reset_ms)

  if (!rl.allowed) {
    return { ok: false, response: NextResponse.json(models.err_response('Rate limit exceeded', 'RATE_LIMIT'), { status: 429, headers: hdrs }) }
  }

  let access
  try {
    access = await require_project_permission(req, project_uuid, 'keys_manage')
  } catch (error) {
    return { ok: false, response: workspace_error_response(error, hdrs) }
  }
  const project  = access.project
  const owner_id = access.context.owner_id

  return { ok: true, owner_id, project, hdrs }

}

// !!! 1. MASS GENERATE KEYS !!! \\

const __mass_gen_schema = z.object({
  amount: z.number().int().min(1).max(__max_bulk),
  days  : z.number().int().min(1).max(3650).optional(),
  note  : z.string().max(256).optional(),
})

/**
 * @description POST /api/v3/projects/:project_uuid/users/keys/mass_generate
 *   bulk generate up to 1000 unclaimed keys for a project. keys go into `unused_keys`.
 *   on first execution, the Lua flow MOVES the row into `users` with the bound HWID.
 * @param {NextRequest} req
 * @param {{ project_uuid: string }} params
 * @returns {NextResponse} 201 { generated, keys[] } | 4xx
 */
export async function handle_mass_generate(
  req   : NextRequest,
  params: { project_uuid: string },
): Promise<NextResponse> {

  // - dual-auth: dashboard cookie OR Bearer api_key (the user bot's /bulk_key). other __gate handlers - \\
  // - stay cookie-only. owner + project ownership are gated exactly as __gate does.                    - \\
  const auth = await accept_either_auth(req, 'mass_gen', { permission: 'keys_manage', project_id: params.project_uuid })
  if (!auth.ok) return auth.response
  const owner_id = auth.account_id
  const hdrs     = auth.hdrs

  const project = await projects.project_by_id(params.project_uuid, owner_id).catch(() => null)
  if (!project) {
    return NextResponse.json(models.err_response('Project not found', 'NOT_FOUND'), { status: 404, headers: hdrs })
  }

  const guard = middleware.guard_request(req, { require_json: true })
  if (!guard.ok) {
    return NextResponse.json(models.err_response(guard.error, 'BAD_REQUEST'), { status: 400, headers: hdrs })
  }

  let body: unknown
  try { body = await req.json() }
  catch { return NextResponse.json(models.err_response('Invalid JSON', 'BAD_REQUEST'), { status: 400, headers: hdrs }) }

  const parsed = __mass_gen_schema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json(models.err_response(parsed.error.issues[0].message, 'VALIDATION'), { status: 422, headers: hdrs })
  }

  const { amount, days, note } = parsed.data

  // - keys must bind to a script; pick first one in the project - \\
  const script_id = project.scripts?.[0]?.id
  if (!script_id) {
    return NextResponse.json(models.err_response('Project has no scripts to bind keys to', 'NO_SCRIPTS'), { status: 400, headers: hdrs })
  }

  // - per-account cap: existing unclaimed keys + this batch must stay ≤ 1000. fail fast before  - \\
  // - generating any rows so the audit log doesn't show a half-inserted batch.                  - \\
  try {
    const __existing = await unused_keys.unused_count_by_owner(owner_id)
    if (__existing + amount > __unused_keys_per_account_cap) {
      const __remaining = Math.max(0, __unused_keys_per_account_cap - __existing)
      return NextResponse.json(
        models.err_response(
          `Reached the ${__unused_keys_per_account_cap}-key cap for unclaimed keys on this account (currently ${__existing}, requested ${amount}, ${__remaining} slots remaining).`,
          'CAP_EXCEEDED',
        ),
        { status: 409, headers: hdrs },
      )
    }
  } catch (e) {
    console.log('[ - MASS_GEN - ] count_by_owner failed:', (e as Error).message)
    return NextResponse.json(models.err_response('Failed to validate key cap', 'INTERNAL'), { status: 500, headers: hdrs })
  }

  // - per-plan active-keys cap — atomic reservation of `amount` slots inside a row-level lock. - \\
  let __consumed = false
  try {
    const __res = await plan_enforcement.try_consume_keys(owner_id, amount)
    if (!__res.allowed) {
      return plan_enforcement.plan_limit_response(`Reached your plan's ${__res.cap} active-key limit. Upgrade or remove keys before generating ${amount} more.`, hdrs)
    }
    __consumed = true
  } catch (e) {
    console.log('[ - MASS_GEN - ] try_consume_keys failed:', (e as Error).message)
    return NextResponse.json(models.err_response('Failed to validate plan limit', 'INTERNAL'), { status: 500, headers: hdrs })
  }

  const key_expire: number | null = days
    ? Math.floor(Date.now() / 1000) + days * 86400
    : null

  // - build batch with unique key values - \\
  const __seen = new Set<string>()
  const rows: Omit<unused_key_row, 'created_at'>[] = Array.from({ length: amount }).map(() => {
    let __k = gen_key()
    while (__seen.has(__k)) __k = gen_key()
    __seen.add(__k)
    return {
      key       : __k,
      project_id: project.id,
      script_id,
      key_note  : note ?? '',
      key_expire,
      owner_id,
    }
  })

  let inserted: unused_key_row[]
  try {
    inserted = await unused_keys.unused_insert_batch(rows)
  } catch (e) {
    console.log('[ - MASS_GEN - ] insert failed:', (e as Error).message)
    // - refund the reserved slots so the counter stays accurate after a failed insert - \\
    if (__consumed) await plan_enforcement.release_keys(owner_id, amount)
    return NextResponse.json(models.err_response('Failed to generate keys', 'INTERNAL'), { status: 500, headers: hdrs })
  }

  // - partial insert: refund the diff so counter reflects actual rows persisted - \\
  if (__consumed && inserted.length < amount) {
    await plan_enforcement.release_keys(owner_id, amount - inserted.length)
  }

  audit.audit_log({
    event   : 'key.generate',
    metadata: { mode: 'mass', project_id: project.id, script_id, amount: inserted.length, days, owner_id },
  })

  return NextResponse.json(
    models.ok_response({
      generated: inserted.length,
      keys     : inserted.map(k => ({ key: k.key, key_expire: k.key_expire, created_at: k.created_at })),
    }),
    { status: 201, headers: hdrs },
  )

}

// !!! 2. EXPORT KEYS !!! \\

/**
 * @description GET /api/v3/projects/:project_uuid/users/keys/export?format=txt|json
 *   export keys as a downloadable file, split into UNUSED (from unused_keys) and USED (from users) sections.
 * @param {NextRequest} req
 * @param {{ project_uuid: string }} params
 * @returns {NextResponse} 200 plain-text or json blob | 4xx
 */
export async function handle_keys_export(
  req   : NextRequest,
  params: { project_uuid: string },
): Promise<NextResponse> {

  const gate = await __gate(req, params.project_uuid, 'keys_export')
  if (!gate.ok) return gate.response
  const { project, hdrs } = gate

  const url    = new URL(req.url)
  const format = (url.searchParams.get('format') ?? 'txt').toLowerCase()
  if (format !== 'txt' && format !== 'json') {
    return NextResponse.json(models.err_response('format must be txt or json', 'VALIDATION'), { status: 422, headers: hdrs })
  }

  const __all_unused = await unused_keys.unused_by_project(project.id).catch(() => [])
  const __all_users  = await users_dal.users_by_project(project.id, 10_000, 0).catch(() => [])

  // - export covers truly-unused keys (unused_keys table) + every users row that has a user_key.   - \\
  // - the old "redeemed but awaiting first execution" carve-out (status='no_hwid') was dropped:    - \\
  // - those rows are already in users and don't need a separate section in the export.              - \\
  const __used = __all_users

  // - expiry helpers: -1 = perpetual - \\
  const __now_s = Math.floor(Date.now() / 1000)

  const __days_left_unix = (expire_unix: number | null | undefined): number => {
    if (expire_unix == null) return -1
    return Math.max(0, Math.floor((expire_unix - __now_s) / 86400))
  }

  // - human-readable expiry for the txt export: 'never' for permanent, else 'YYYY-MM-DD (Nd left)'. - \\
  const __expire_str = (expire_unix: number | null | undefined): string => {
    if (expire_unix == null) return 'never'
    const __date = new Date(expire_unix * 1000).toISOString().slice(0, 10)
    return `${__date} (${__days_left_unix(expire_unix)}d left)`
  }

  if (format === 'txt') {
    const __lines: string[] = []
    __lines.push('--## UNUSED KEYS:')
    for (const k of __all_unused) {
      __lines.push(`${k.key} | note=${k.key_note || '-'} | expire=${__expire_str(k.key_expire)}`)
    }
    __lines.push('')
    __lines.push('--## USED KEYS:')
    for (const u of __used) {
      if (!u.user_key) continue
      const __did  = u.discord_id ?? '-'
      const __note = u.note ?? u.key_note ?? ''
      __lines.push(`${u.user_key} (Discord ID = ${__did}) | note=${__note || '-'} | expire=${__expire_str(u.key_expire)}`)
    }
    return new NextResponse(__lines.join('\n'), {
      status : 200,
      headers: {
        ...hdrs,
        'Content-Type'       : 'text/plain; charset=utf-8',
        'Content-Disposition': `attachment; filename="keys_${project.id}.txt"`,
      },
    })
  }

  // - json (with section headers; not strict JSON) - \\
  // - discord_username + discord_avatar are intentionally OMITTED from the json export — they're     - \\
  // - profile data resolved on-demand by the dashboard's Discord proxy, not authoritative state, so - \\
  // - including them here would just ship stale snapshots to the downloaded file.                    - \\
  const __unused_objs = __all_unused.map(k => ({
    key       : k.key,
    key_note  : k.key_note ?? '',
    key_expire: k.key_expire ?? -1,
    key_days  : __days_left_unix(k.key_expire),
  }))

  const __used_objs = __used
    .filter((u: user_row) => !!u.user_key)
    .map((u: user_row) => ({
      user_key   : u.user_key as string,
      user_note  : u.note ?? u.key_note ?? '',
      key_expire : u.key_expire ?? -1,
      key_days   : __days_left_unix(u.key_expire),
      discord_id : u.discord_id  ?? null,
      fingerprint: u.fingerprint ?? null,
    }))

  const body = [
    '--## UNUSED KEYS:',
    JSON.stringify(__unused_objs, null, 2),
    '',
    '--## USED KEYS:',
    JSON.stringify(__used_objs, null, 2),
  ].join('\n')

  return new NextResponse(body, {
    status : 200,
    headers: {
      ...hdrs,
      'Content-Type'       : 'application/json; charset=utf-8',
      'Content-Disposition': `attachment; filename="keys_${project.id}.json"`,
    },
  })

}

// !!! 3. IMPORT USERS !!! \\

// - import is whitelist-only now: every row MUST carry a discord_id, and the key is always generated - \\
// -  server-side (clients can't ship their own — only lua-aegis mints the 32-char format we accept).  - \\
// -  the old unused_keys / cap / key-mapping branches are gone; this endpoint now produces only         - \\
// -  pre-whitelisted users rows (status='no_hwid', fingerprint null) and the response is a flat count.  - \\
const __discord_id_re = /^\d{17,20}$/

const __import_body_schema = z.object({
  entries: z.array(z.object({
    discord_id: z.string().regex(__discord_id_re),                // - REQUIRED — no row without one - \\
    note      : z.string().max(256),
    key_expire: z.number().int().positive().nullable(),           // - absolute unix seconds; null = perpetual - \\
  })).min(1).max(__max_import),
})

/**
 * @description POST /api/v3/projects/:project_uuid/users/import (JSON body: { entries })
 *   bulk pre-whitelist by discord_id. every entry inserts one row into users.* with a freshly
 *   generated key, status='no_hwid', and (when Discord answers) the resolved username + avatar
 *   cached. there is no fallback to unused_keys — the import wizard rejects rows without a
 *   discord_id before the request is sent.
 * @param {NextRequest} req
 * @param {{ project_uuid: string }} params
 * @returns {NextResponse} 201 { imported } | 4xx
 */
export async function handle_users_import(
  req   : NextRequest,
  params: { project_uuid: string },
): Promise<NextResponse> {

  const gate = await __gate(req, params.project_uuid, 'users_import')
  if (!gate.ok) return gate.response
  const { owner_id, project, hdrs } = gate

  // - allow_multiple_keys on → don't pre-skip already-whitelisted ids; mint a key for every entry. - \\
  const __allow_multi = project.settings?.allow_multiple_keys ?? false

  const script_id = project.scripts?.[0]?.id
  if (!script_id) {
    return NextResponse.json(models.err_response('Project has no scripts to bind keys to', 'NO_SCRIPTS'), { status: 400, headers: hdrs })
  }

  let body: unknown
  try { body = await req.json() }
  catch { return NextResponse.json(models.err_response('Invalid JSON body', 'BAD_REQUEST'), { status: 400, headers: hdrs }) }

  const __parsed = __import_body_schema.safeParse(body)
  if (!__parsed.success) {
    // - first issue carries the path (e.g. ['entries', 12, 'discord_id']); surface row + field so the - \\
    // - client toast tells the user exactly which entry failed instead of a generic 422.               - \\
    const __issue = __parsed.error.issues[0]
    const __path  = __issue.path.length > 0
      ? __issue.path.map(p => typeof p === 'number' ? `[${p}]` : `.${p}`).join('').replace(/^\./, '')
      : '<root>'
    const __msg = `Validation failed at ${__path}: ${__issue.message}`
    console.log('[ - USERS_IMPORT - ] zod reject:', __msg, __issue)
    return NextResponse.json(models.err_response(__msg, 'VALIDATION'), { status: 422, headers: hdrs })
  }
  const entries = __parsed.data.entries

  // - INPUT DEDUPE — first occurrence wins. duplicates within the same batch would trip Postgres   - \\
  // - with "command cannot affect row a second time" on the ON CONFLICT upsert (one conflict target  - \\
  // - cannot match two rows in the same statement). also captures the discord_ids we'll skip so the   - \\
  // - response reports what got dropped.                                                                - \\
  const __dup_in_batch: Array<{ discord_id: string; reason: 'duplicate_in_batch' }> = []
  const __by_did = new Map<string, typeof entries[number]>()
  for (const __e of entries) {
    if (__by_did.has(__e.discord_id)) {
      __dup_in_batch.push({ discord_id: __e.discord_id, reason: 'duplicate_in_batch' })
      continue
    }
    __by_did.set(__e.discord_id, __e)
  }
  const __unique_entries = Array.from(__by_did.values())

  // - PRE-SKIP EXISTING — query users for ids already whitelisted in this project, so re-importing   - \\
  // - the same id doesn't mint a duplicate. skipped entirely when allow_multiple_keys is on (every   - \\
  // - entry then gets its own key).                                                                  - \\
  let __existing_set: Set<string> = new Set()
  if (!__allow_multi) {
    try {
      __existing_set = await users_dal.users_existing_discord_ids(project.id, __unique_entries.map(e => e.discord_id))
    } catch (e) {
      console.log('[ - USERS_IMPORT - ] users_existing_discord_ids failed:', (e as Error).message)
      return NextResponse.json(models.err_response('Failed to check existing whitelist', 'INTERNAL'), { status: 500, headers: hdrs })
    }
  }

  const __already: Array<{ discord_id: string; reason: 'already_whitelisted' }> = []
  const __to_insert: typeof __unique_entries = []
  for (const __e of __unique_entries) {
    if (__existing_set.has(__e.discord_id)) {
      __already.push({ discord_id: __e.discord_id, reason: 'already_whitelisted' })
      continue
    }
    __to_insert.push(__e)
  }

  // - early-out: every requested id was a duplicate or already whitelisted. nothing to reserve, no - \\
  // - insert needed; respond with the skip breakdown so the caller still sees what happened.        - \\
  if (__to_insert.length === 0) {
    return NextResponse.json(
      models.ok_response({
        message        : 'Bulk whitelist complete',
        total_requested: entries.length,
        total_generated: 0,
        total_skipped  : __dup_in_batch.length + __already.length,
        generated      : [],
        skipped        : [...__dup_in_batch, ...__already],
      }),
      { status: 200, headers: hdrs },
    )
  }

  // - per-plan active-keys cap — atomic reservation of __to_insert.length slots (NOT the original  - \\
  // - entries.length, which would over-reserve when input had dupes / existing rows).               - \\
  let __consumed = false
  try {
    const __res = await plan_enforcement.try_consume_keys(owner_id, __to_insert.length)
    if (!__res.allowed) {
      return plan_enforcement.plan_limit_response(`Reached your plan's ${__res.cap} active-key limit. Upgrade or remove keys before importing ${__to_insert.length} more.`, hdrs)
    }
    __consumed = true
  } catch (e) {
    console.log('[ - USERS_IMPORT - ] try_consume_keys failed:', (e as Error).message)
    return NextResponse.json(models.err_response('Failed to validate plan limit', 'INTERNAL'), { status: 500, headers: hdrs })
  }

  // - generate a unique key for every entry. server-side only — clients can't supply keys. - \\
  const __seen = new Set<string>()
  const __finalized = __to_insert.map(e => {
    let __k = gen_key()
    while (__seen.has(__k)) __k = gen_key()
    __seen.add(__k)
    return { ...e, key: __k }
  })

  // - Discord profile (username + avatar) is intentionally NOT fetched synchronously here. previously - \\
  // - we hit /users/{id} via discord_user_lookup for every unique snowflake before insert, but a 1k    - \\
  // - row import would burn through the per-route bucket and Discord would 429 the trailing chunks    - \\
  // - (visible as `Discord API 429` spam in the controller log). the rows insert with username +      - \\
  // - avatar set to null; the users list page's __fetch_dc_avatars batches them to /discord/user/      - \\
  // - details on first render, which both displays the profile AND triggers __reconcile_users_cache    - \\
  // - to persist the username + avatar back to users.* (see v3.discord_user.controller.ts). same end   - \\
  // - state, no rate-limit storm, instant 201.                                                          - \\
  let __batch: Awaited<ReturnType<typeof users_dal.users_redeem_batch>> = []
  try {
    __batch = await users_dal.users_redeem_batch(__finalized.map(e => ({
      project_id      : project.id,
      script_id,
      user_key        : e.key,
      discord_id      : e.discord_id,
      discord_username: null,
      discord_avatar  : null,
      key_note        : e.note,
      key_expire      : e.key_expire,
    })))
  } catch (e) {
    console.log('[ - USERS_IMPORT - ] users_redeem_batch failed:', (e as Error).message)
    // - refund every reserved slot — none of the rows persisted - \\
    if (__consumed) await plan_enforcement.release_keys(owner_id, __to_insert.length)
    return NextResponse.json(
      models.err_response('Failed to whitelist users — database rejected the insert. Try again or contact support if it persists.', 'INTERNAL'),
      { status: 500, headers: hdrs },
    )
  }

  const inserted = __batch.length

  // - race-lost rows (won by a concurrent writer in the partial-index window) — onConflict's silent  - \\
  // - drop means the returned array is shorter than __finalized. report those as race_already_whitelisted. - \\
  const __inserted_ids = new Set(__batch.map(r => r.discord_id).filter((v): v is string => !!v))
  const __raced: Array<{ discord_id: string; reason: 'race_already_whitelisted' }> = []
  for (const __e of __finalized) {
    if (!__inserted_ids.has(__e.discord_id)) {
      __raced.push({ discord_id: __e.discord_id, reason: 'race_already_whitelisted' })
    }
  }

  // - refund the diff between what we reserved and what actually persisted - \\
  if (__consumed && inserted < __to_insert.length) {
    await plan_enforcement.release_keys(owner_id, __to_insert.length - inserted)
  }

  audit.audit_log({
    event   : 'key.generate',
    metadata: {
      mode      : 'import',
      project_id: project.id,
      script_id,
      requested : entries.length,
      imported  : inserted,
      skipped   : __dup_in_batch.length + __already.length + __raced.length,
    },
  })

  const __generated = __batch.map(r => ({
    discord_id   : r.discord_id,
    generated_key: r.user_key,
    key_expire   : r.key_expire ?? null,
  }))

  return NextResponse.json(
    models.ok_response({
      message        : 'Bulk whitelist complete',
      total_requested: entries.length,
      total_generated: inserted,
      total_skipped  : __dup_in_batch.length + __already.length + __raced.length,
      generated      : __generated,
      skipped        : [...__dup_in_batch, ...__already, ...__raced],
    }),
    { status: 201, headers: hdrs },
  )

}

// !!! 4. MASS COMPENSATE DAYS !!! \\

const __compensate_schema = z.object({
  days: z.number().int().min(1).max(3650),
})

/**
 * @description POST /api/v3/projects/:project_uuid/users/compensate
 *   adds N days to key_expire on every non-permanent key in the project — both unclaimed (unused_keys) and claimed (users).
 *   if a key was already expired, anchors extension to NOW so users get a fresh window.
 *   permanent keys (key_expire IS NULL) are left untouched.
 * @param {NextRequest} req
 * @param {{ project_uuid: string }} params
 * @returns {NextResponse} 200 { updated_unused, updated_users } | 4xx
 */
export async function handle_users_compensate(
  req   : NextRequest,
  params: { project_uuid: string },
): Promise<NextResponse> {

  const gate = await __gate(req, params.project_uuid, 'users_compensate')
  if (!gate.ok) return gate.response
  const { owner_id, project, hdrs } = gate

  const guard = middleware.guard_request(req, { require_json: true })
  if (!guard.ok) {
    return NextResponse.json(models.err_response(guard.error, 'BAD_REQUEST'), { status: 400, headers: hdrs })
  }

  let body: unknown
  try { body = await req.json() }
  catch { return NextResponse.json(models.err_response('Invalid JSON', 'BAD_REQUEST'), { status: 400, headers: hdrs }) }

  const parsed = __compensate_schema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json(models.err_response(parsed.error.issues[0].message, 'VALIDATION'), { status: 422, headers: hdrs })
  }

  const { days } = parsed.data

  let updated_unused = 0
  let updated_users  = 0
  try {
    updated_unused = await unused_keys.unused_extend_expiry_by_project(project.id, days)
    updated_users  = await users_dal.users_extend_expiry_by_project(project.id, days)
  } catch (e) {
    console.log('[ - COMPENSATE - ] update failed:', (e as Error).message)
    return NextResponse.json(models.err_response('Failed to compensate users', 'INTERNAL'), { status: 500, headers: hdrs })
  }

  audit.audit_log({
    event   : 'key.generate',
    metadata: { mode: 'compensate', project_id: project.id, days, updated_unused, updated_users, owner_id },
  })

  return NextResponse.json(
    models.ok_response({ updated_unused, updated_users, total: updated_unused + updated_users }),
    { status: 200, headers: hdrs },
  )

}

// !!! 5. FREEZE / UNFREEZE KEYS !!! \\

const __freeze_schema = z.object({
  user_ids      : z.array(z.string().uuid()).min(1).max(__max_bulk).optional(),
  all_in_project: z.boolean().optional(),
  frozen        : z.boolean(),
}).refine(d => d.all_in_project === true || (Array.isArray(d.user_ids) && d.user_ids.length > 0), {
  message: 'Provide user_ids or set all_in_project',
})

/**
 * @description POST /api/v3/projects/:project_uuid/users/freeze
 *   freeze (pause remaining time + block execution) or unfreeze keys. two modes:
 *     - selected: { user_ids, frozen } — the given claimed keys (single + bulk).
 *     - project-wide: { all_in_project: true, frozen } — every claimed key in the project.
 *   on freeze, live sessions bound to the affected keys are force-expired so execution stops within
 *   one heartbeat.
 * @param {NextRequest} req
 * @param {{ project_uuid: string }} params
 * @returns {NextResponse} 200 { affected, frozen } | 4xx
 */
export async function handle_users_freeze(
  req   : NextRequest,
  params: { project_uuid: string },
): Promise<NextResponse> {

  const gate = await __gate(req, params.project_uuid, 'users_freeze')
  if (!gate.ok) return gate.response
  const { owner_id, project, hdrs } = gate

  const guard = middleware.guard_request(req, { require_json: true })
  if (!guard.ok) {
    return NextResponse.json(models.err_response(guard.error, 'BAD_REQUEST'), { status: 400, headers: hdrs })
  }

  let body: unknown
  try { body = await req.json() }
  catch { return NextResponse.json(models.err_response('Invalid JSON', 'BAD_REQUEST'), { status: 400, headers: hdrs }) }

  const parsed = __freeze_schema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json(models.err_response(parsed.error.issues[0].message, 'VALIDATION'), { status: 422, headers: hdrs })
  }

  const { user_ids, all_in_project, frozen } = parsed.data

  let affected = 0
  try {
    if (all_in_project) {
      affected = frozen
        ? await users_dal.users_freeze_all(project.id)
        : await users_dal.users_unfreeze_all(project.id)
    } else if (frozen) {
      affected = await users_dal.users_freeze(project.id, user_ids!)
    } else {
      affected = await users_dal.users_unfreeze(project.id, user_ids!)
    }
  } catch (e) {
    console.log(`[ - FREEZE - ] ${frozen ? 'freeze' : 'unfreeze'} failed:`, (e as Error).message)
    return NextResponse.json(models.err_response(`Failed to ${frozen ? 'freeze' : 'unfreeze'} keys`, 'INTERNAL'), { status: 500, headers: hdrs })
  }
  if (frozen) {
    await __dispatch_frozen_user_sweeps(project.id, all_in_project ? null : user_ids!)
  }

  audit.audit_log({
    event   : 'user.update',
    metadata: { mode: frozen ? 'freeze' : 'unfreeze', scope: all_in_project ? 'all' : 'selected', project_id: project.id, requested: all_in_project ? 'all' : user_ids!.length, affected, owner_id },
  })

  return NextResponse.json(
    models.ok_response({ affected, frozen }),
    { status: 200, headers: hdrs },
  )

}
