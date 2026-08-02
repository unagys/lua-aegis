import { NextRequest, NextResponse }       from 'next/server'
import { z }                               from 'zod'
import { accept_either_auth }              from '@core/security/accept_either_auth'
import { parse_expire_time }               from '@core/security/parse_expire_time'
import { discord_user_lookup }             from '@/controller/v3/discord/v3.discord_user.controller'
import * as projects                       from '@core/database/dal/projects'
import * as users_dal                      from '@core/database/dal/users'
import * as unused_keys                    from '@core/database/dal/unused_keys'
import * as sessions_dal                   from '@core/database/dal/sessions'
import * as plan_enforcement               from '@core/security/plan_enforcement'
import * as active_session_policy          from '@core/security/active_session_policy'
import * as active_session_terminal        from '@core/security/active_session_terminal'
import * as audit                          from '@core/logger/audit'
import * as models                         from '@/models'
import type { project_with_scripts }       from '@core/database/dal/projects'
import { __key_length, __key_alphabet }    from '@/lib/constants'
import { proj_users_project_get_or_load,
         proj_users_cache_invalidate }     from '@core/cache/projects_users_cache'
import { account_details_cache_invalidate } from '@core/cache/account_details_cache'

// - top-level handlers for POST / PATCH / DELETE / GET on /api/v3/projects/{uuid}/users.            - \\
// - implements the §1 spec from project_api_v3_redesign:                                             - \\
// -   POST   { discord_id, note?, expire_time? }                  → single whitelist                  - \\
// -   POST   { discord_ids: [...], note?, expire_time? }          → bulk whitelist                    - \\
// -   PATCH  { script_key, note?, expire_time? }                  → update note / expiry             - \\
// -   DELETE { script_key }                                       → delete key (unclaimed) or revoke - \\
// -   GET    ?limit=&offset=                                      → paginated list (bot-facing)      - \\
// -                                                                                                    - \\
// - all routes auth via Bearer api_key + verify project ownership.                                    - \\

const __discord_id_re = /^\d{17,20}$/
const __key_re        = /^[A-Za-z0-9]{32}$/

// - hard per-request ceiling for bulk whitelist. defensive against memory/timeout vectors INDEPENDENT - \\
// - of the per-plan key cap (plan cap is checked atomically via try_consume_keys). reasoning:          - \\
// -   - request body parse: 5000 × 20-byte snowflakes ≈ 100KB raw → ~3MB heap parsed; N concurrent     - \\
// -     calls would not OOM Node (rate-limit at __bot_gate bounds RPS).                                - \\
// -   - DB cost: chunked SELECT (500/IN) + INSERT (1000/batch) → ~5-7s realistic at 5000 rows, well    - \\
// -     under Cloudflare's 100s edge cutoff.                                                            - \\
// -   - response payload: 5000 × ~80 bytes ≈ 400KB — fine.                                              - \\
// - users importing more than 5000 split the call client-side. plan caps go up to 150k (max tier)     - \\
// - so larger imports are 30 sequential requests, not 1 monolith.                                       - \\
const __max_mass            = 5_000
const __insert_chunk_size   = 1_000   // - 12 cols × 1000 rows = 12k bind params, well under PG's 65,535 cap   - \\
const __discord_warmup_skip = 200     // - skip parallel Discord lookup above this; CF ban shield + rate limit  - \\
                                       // - protect Discord, lazy fill via loader auth_init covers the gap.       - \\

interface __ctx_ok {
  ok        : true
  account_id: string
  project   : project_with_scripts
  hdrs      : Record<string, string>
}

interface __ctx_err {
  ok      : false
  response: NextResponse
}

/**
 * @description bearer api_key gate + project ownership check. shared across all unified handlers.
 * @param {NextRequest} req
 * @param {string} project_uuid
 * @param {string} bucket
 * @returns {Promise<__ctx_ok | __ctx_err>}
 */
async function __bot_gate(

  req         : NextRequest,
  project_uuid: string,
  bucket      : string,

): Promise<__ctx_ok | __ctx_err> {

  const gate = await accept_either_auth(req, bucket, {
    permission: req.method === 'GET' ? 'keys_view' : 'keys_manage',
    project_id: project_uuid,
  })
  if (!gate.ok) return gate
  const { account_id, hdrs } = gate

  const project = await projects.project_by_id(project_uuid, account_id).catch(() => null)
  if (!project) {
    return {
      ok      : false,
      response: NextResponse.json(
        models.err_response('Project not found', 'NOT_FOUND'),
        { status: 404, headers: hdrs },
      ),
    }
  }

  return { ok: true, account_id, project, hdrs }

}

/**
 * @description fresh 32-char mixed-case license key.
 * @returns {string}
 */
function __gen_key(): string {

  const arr = crypto.getRandomValues(new Uint8Array(__key_length))
  return Array.from(arr).map(b => __key_alphabet[b % __key_alphabet.length]).join('')

}

/**
 * @description issue a single key bound to a discord_id by inserting straight into users (status='no_hwid').
 *   mirrors the path used by handle_bot_whitelist. requires the project to have at least one script.
 * @returns {Promise<{ ok: true; user: users_dal.user_row } | { ok: false; reason: string }>}
 */
async function __issue_key_for_discord(

  project   : project_with_scripts,
  discord_id: string,
  note      : string | null,
  key_expire: number | null,
  pre_resolved?: { discord_username?: string | null; discord_avatar?: string | null },

): Promise<{ ok: true; user: users_dal.user_row } | { ok: false; reason: string }> {

  const __script_id = project.scripts?.[0]?.id
  if (!__script_id) return { ok: false, reason: 'Project has no scripts to bind keys to' }

  // - if caller already has username/avatar (e.g. bot fetched from Discord cache), skip the API      - \\
  // - lookup entirely. otherwise fall back to server-side resolve via discord_user_lookup (LRU cache  - \\
  // - → DB → Discord API with bot token round-robin). null on failure → degrade gracefully.            - \\
  const __has_pre = pre_resolved?.discord_username
  const __dc = __has_pre ? null : await discord_user_lookup(discord_id).catch(() => null)

  const __key = __gen_key()
  try {
    const user = await users_dal.user_redeem_key({
      project_id      : project.id,
      script_id       : __script_id,
      user_key        : __key,
      discord_id,
      discord_username: pre_resolved?.discord_username ?? __dc?.username   ?? null,
      discord_avatar  : pre_resolved?.discord_avatar   ?? __dc?.avatar_url ?? null,
      key_note        : note,
      key_expire      : key_expire,
    })
    return { ok: true, user }
  } catch (e) {
    console.log('[ - USERS_ISSUE_KEY - ]', (e as Error).message)
    return { ok: false, reason: 'Failed to insert key' }
  }

}

// !!! POST — whitelist (single or bulk depending on body shape) !!! \\

// - whitelist for discord_avatar URLs. discord serves user avatars from cdn.discordapp.com (legacy   - \\
// - cdn.discord.com also valid). rejecting non-discord hosts blocks the dashboard from rendering     - \\
// - attacker-controlled URLs (tracking pixels, ssrf via Next.js image optimizer, data: URI privacy   - \\
// - leak). callers that don't have an avatar should pass null/undefined, not a placeholder URL.       - \\
const __discord_avatar_re = /^https:\/\/(?:cdn\.discordapp\.com|cdn\.discord\.com)\//

const __post_single_schema = z.object({
  discord_id      : z.string().regex(__discord_id_re),
  discord_username: z.string().max(64).optional(),
  discord_avatar  : z.string().max(256).regex(__discord_avatar_re, 'discord_avatar must be a discordapp.com CDN URL').nullable().optional(),
  note            : z.string().max(256).optional(),
  expire_time     : z.union([z.string(), z.number()]).optional(),
})

const __post_bulk_schema = z.object({
  discord_ids: z.array(z.string().regex(__discord_id_re))
                .min(1, 'discord_ids must contain at least 1 entry')
                .max(__max_mass, `discord_ids exceeds the ${__max_mass} per-request limit — split into multiple calls`),
  note       : z.string().max(256).optional(),
  expire_time: z.union([z.string(), z.number()]).optional(),
})

/**
 * @description POST /api/v3/projects/:project_uuid/users — body-shape-dispatched whitelist.
 *   `{ discord_id }` → single key. `{ discord_ids: [...] }` → bulk (max 5000/request).
 *
 *   Bulk path optimizations (vs the legacy 100-cap sequential loop):
 *     - 1 chunked SELECT for dedupe (500 per IN clause) instead of N round trips
 *     - chunked INSERT via users_redeem_batch (1000 / chunk) instead of per-row insert
 *     - Discord username/avatar warmup skipped above 200 ids (lazy fill at loader auth_init)
 *
 *   Plan cap is enforced atomically via try_consume_keys AFTER dedupe — so already-whitelisted
 *   rows in the request never consume new slots. Failed insert chunks refund the unused reservation.
 *
 * @param {NextRequest} req
 * @param {{ project_uuid: string }} params
 * @returns {Promise<NextResponse>}
 */
export async function handle_users_post(

  req   : NextRequest,
  params: { project_uuid: string },

): Promise<NextResponse> {

  const ctx = await __bot_gate(req, params.project_uuid, 'users_post')
  if (!ctx.ok) return ctx.response
  const { account_id, project, hdrs } = ctx

  // - when the project allows multiple keys per user, every whitelist issues a fresh key — skip the - \\
  // - "already whitelisted" pre-checks (single + bulk dedupe) so a user can stack keys.             - \\
  const __allow_multi = project.settings?.allow_multiple_keys ?? false

  let body: unknown
  try { body = await req.json() }
  catch { return NextResponse.json(models.err_response('Invalid JSON', 'BAD_REQUEST'), { status: 400, headers: hdrs }) }

  const __is_bulk = body && typeof body === 'object' && Array.isArray((body as { discord_ids?: unknown }).discord_ids)

  if (__is_bulk) {
    const parsed = __post_bulk_schema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json(models.err_response(parsed.error.issues[0].message, 'VALIDATION'), { status: 422, headers: hdrs })
    }
    const __exp = parse_expire_time(parsed.data.expire_time)
    if (!__exp.ok) {
      return NextResponse.json(models.err_response(__exp.message, 'VALIDATION'), { status: 422, headers: hdrs })
    }

    const __script_id = project.scripts?.[0]?.id
    if (!__script_id) {
      return NextResponse.json(
        models.err_response('Project has no scripts to bind keys to', 'NO_SCRIPT'),
        { status: 422, headers: hdrs },
      )
    }

    // - 1. dedupe within the batch + against existing claimed users in ONE chunked SELECT (500/IN). - \\
    // -    when allow_multiple_keys is on we skip the existing-user pre-skip → every id gets a key.  - \\
    const __unique = Array.from(new Set(parsed.data.discord_ids))
    let __existing: Set<string> = new Set()
    if (!__allow_multi) {
      try {
        __existing = await users_dal.users_existing_discord_ids(project.id, __unique)
      } catch (e) {
        console.log('[ - USERS_UNIFIED - ] bulk dedupe lookup failed:', (e as Error).message)
        return NextResponse.json(models.err_response('Failed to check existing users', 'INTERNAL'), { status: 500, headers: hdrs })
      }
    }

    const __to_issue = __unique.filter(__did => !__existing.has(__did))
    const __skipped: Array<{ discord_id: string; reason: string }> = []
    for (const __did of __unique) {
      if (__existing.has(__did)) __skipped.push({ discord_id: __did, reason: 'already_whitelisted' })
    }

    // - 2. atomically reserve plan slots ONLY for the to-issue count (already-whitelisted rows don't  - \\
    // -    consume new slots). Unused slots refunded after the insert phase if any chunk fails.        - \\
    let __consumed_slots = 0
    if (__to_issue.length > 0) {
      try {
        const __res = await plan_enforcement.try_consume_keys(account_id, __to_issue.length)
        if (!__res.allowed) {
          const __cap_str = Number.isFinite(__res.cap) ? __res.cap.toString() : 'unlimited'
          return plan_enforcement.plan_limit_response(
            `Reached your plan's ${__cap_str} active-key limit. ${__to_issue.length} new keys requested. Upgrade or remove keys.`,
            hdrs,
          )
        }
        __consumed_slots = __to_issue.length
      } catch (e) {
        console.log('[ - USERS_UNIFIED - ] try_consume_keys (bulk) failed:', (e as Error).message)
        return NextResponse.json(models.err_response('Failed to validate plan limit', 'INTERNAL'), { status: 500, headers: hdrs })
      }
    }

    // - 3. Discord username/avatar warmup is parallel — skip for batches above __discord_warmup_skip - \\
    // -    so we don't trip Discord's rate limit + the CF ban shield at 5k 4xx/10min. for larger     - \\
    // -    batches the loader's auth_init fills these lazily via resolve_or_fetch_discord_profile.    - \\
    const __discord_meta = new Map<string, { username: string | null; avatar: string | null }>()
    if (__to_issue.length > 0 && __to_issue.length <= __discord_warmup_skip) {
      const __res = await Promise.allSettled(__to_issue.map(__did => discord_user_lookup(__did)))
      __to_issue.forEach((__did, __i) => {
        const __r = __res[__i]
        if (__r.status === 'fulfilled' && __r.value) {
          __discord_meta.set(__did, { username: __r.value.username ?? null, avatar: __r.value.avatar_url ?? null })
        }
      })
    }

    // - 4. chunked upsert via users_redeem_batch (1000 rows / chunk). dal uses                       - \\
    // -    .upsert(..., { ignoreDuplicates: true, onConflict: 'project_id,discord_id' }) so a race    - \\
    // -    with a concurrent bulk request silently drops the duplicate instead of rolling the whole   - \\
    // -    chunk back. ids missing from the returned set get reported as race-lost so the caller     - \\
    // -    knows which to retry / skip — distinct from 'insert_failed' (the chunk literally threw).   - \\
    const __generated: Array<{ discord_id: string; generated_key: string; key_expire: number | null }> = []
    for (let __i = 0; __i < __to_issue.length; __i += __insert_chunk_size) {
      const __slice = __to_issue.slice(__i, __i + __insert_chunk_size)
      const __rows  = __slice.map(__did => {
        const __meta = __discord_meta.get(__did)
        return {
          project_id      : project.id,
          script_id       : __script_id,
          user_key        : __gen_key(),
          discord_id      : __did,
          discord_username: __meta?.username ?? null,
          discord_avatar  : __meta?.avatar   ?? null,
          key_note        : parsed.data.note ?? null,
          key_expire      : __exp.expire,
        }
      })
      try {
        const __inserted = await users_dal.users_redeem_batch(__rows)
        const __seen     = new Set<string>()
        for (const __r of __inserted) {
          if (__r.discord_id) __seen.add(__r.discord_id)
          __generated.push({
            discord_id   : __r.discord_id ?? '',
            generated_key: __r.user_key,
            key_expire   : __r.key_expire ?? null,
          })
        }
        // - race-lost: id was in the slice but isn't in the returned set → a concurrent request    - \\
        // -            already wrote the (project_id, discord_id) row before our upsert ran.        - \\
        for (const __did of __slice) {
          if (!__seen.has(__did)) __skipped.push({ discord_id: __did, reason: 'race_already_whitelisted' })
        }
      } catch (e) {
        console.log('[ - USERS_UNIFIED - ] bulk insert chunk failed:', (e as Error).message, '| chunk:', __slice.length)
        for (const __did of __slice) __skipped.push({ discord_id: __did, reason: 'insert_failed' })
      }
    }

    // - 5. refund slots reserved but never inserted (chunk failures). - \\
    const __unused = __consumed_slots - __generated.length
    if (__unused > 0) await plan_enforcement.release_keys(account_id, __unused)

    audit.audit_log({
      event   : 'key.generate',
      metadata: {
        mode        : 'bot_bulk',
        project_id  : project.id,
        owner_id    : account_id,
        requested   : __unique.length,
        generated   : __generated.length,
        skipped     : __skipped.length,
      },
    })

    if (__generated.length > 0) {
      void proj_users_cache_invalidate(account_id, project.id)
  void account_details_cache_invalidate(account_id)
      // - bust /accounts/details cache so the dashboard /scripts page's "Active Keys X of Y" card  - \\
      // - reflects the newly-consumed slots on next fetch. matches the obfuscations + script paths. - \\
      void account_details_cache_invalidate(account_id)
    }

    return NextResponse.json(
      models.ok_response({
        message        : 'Bulk whitelist complete',
        total_requested: __unique.length,
        total_generated: __generated.length,
        total_skipped  : __skipped.length,
        generated      : __generated,
        skipped        : __skipped,
      }),
      { status: 200, headers: hdrs },
    )
  }

  // - single -\\
  const parsed = __post_single_schema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json(models.err_response(parsed.error.issues[0].message, 'VALIDATION'), { status: 422, headers: hdrs })
  }
  const __exp = parse_expire_time(parsed.data.expire_time)
  if (!__exp.ok) {
    return NextResponse.json(models.err_response(__exp.message, 'VALIDATION'), { status: 422, headers: hdrs })
  }

  if (!__allow_multi) {
    const __existing = await users_dal.user_by_discord(project.id, parsed.data.discord_id).catch(() => null)
    if (__existing) {
      return NextResponse.json(
        models.err_response('User is already whitelisted on this project', 'ALREADY_HAS_KEY'),
        { status: 409, headers: hdrs },
      )
    }
  }

  // - per-plan active-keys cap. atomically reserve 1 slot; refund on issue failure. - \\
  let __consumed = false
  try {
    const __res = await plan_enforcement.try_consume_keys(account_id, 1)
    if (!__res.allowed) {
      return plan_enforcement.plan_limit_response(`Reached your plan's ${__res.cap} active-key limit. Upgrade or remove keys.`, hdrs)
    }
    __consumed = true
  } catch (e) {
    console.log('[ - USERS_UNIFIED - ] try_consume_keys (single) failed:', (e as Error).message)
    return NextResponse.json(models.err_response('Failed to validate plan limit', 'INTERNAL'), { status: 500, headers: hdrs })
  }

  const __r = await __issue_key_for_discord(project, parsed.data.discord_id, parsed.data.note ?? null, __exp.expire, {
    discord_username: parsed.data.discord_username ?? null,
    discord_avatar  : parsed.data.discord_avatar   ?? null,
  })
  if (!__r.ok) {
    // - refund the reserved slot since the issue failed - \\
    if (__consumed) await plan_enforcement.release_keys(account_id, 1)
    return NextResponse.json(models.err_response(__r.reason, 'INTERNAL'), { status: 500, headers: hdrs })
  }

  audit.audit_log({ event: 'key.generate', metadata: { mode: 'bot_single', project_id: project.id, discord_id: parsed.data.discord_id, owner_id: account_id } })

  // - bust the per-project + owner caches so the next GET reflects the new row immediately. - \\
  void proj_users_cache_invalidate(account_id, project.id)
  void account_details_cache_invalidate(account_id)

  return NextResponse.json(
    models.ok_response({
      message      : 'Whitelisted',
      generated_key: __r.user.user_key,
      key_expire   : __r.user.key_expire ?? null,
      discord_id   : __r.user.discord_id ?? null,
    }),
    { status: 200, headers: hdrs },
  )

}

// !!! PATCH — update note / expiry on a key !!! \\

const __patch_schema = z.object({
  script_key  : z.string().regex(__key_re),
  note        : z.string().max(256).optional(),
  expire_time : z.union([z.string(), z.number()]).optional(),
})

/**
 * @description PATCH /api/v3/projects/:project_uuid/users — update note/expiry on a script_key.
 *   v1 supports claimed users only (resolves via users table). unclaimed unused_keys mutations
 *   would need new DAL ops and aren't covered here.
 * @param {NextRequest} req
 * @param {{ project_uuid: string }} params
 * @returns {Promise<NextResponse>}
 */
export async function handle_users_patch(

  req   : NextRequest,
  params: { project_uuid: string },

): Promise<NextResponse> {

  const ctx = await __bot_gate(req, params.project_uuid, 'users_patch')
  if (!ctx.ok) return ctx.response
  const { account_id, project, hdrs } = ctx

  let body: unknown
  try { body = await req.json() }
  catch { return NextResponse.json(models.err_response('Invalid JSON', 'BAD_REQUEST'), { status: 400, headers: hdrs }) }

  const parsed = __patch_schema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json(models.err_response(parsed.error.issues[0].message, 'VALIDATION'), { status: 422, headers: hdrs })
  }

  const __exp_provided = parsed.data.expire_time !== undefined
  let __exp: number | null = null
  if (__exp_provided) {
    const __r = parse_expire_time(parsed.data.expire_time)
    if (!__r.ok) {
      return NextResponse.json(models.err_response(__r.message, 'VALIDATION'), { status: 422, headers: hdrs })
    }
    __exp = __r.expire
  }

  const __user = await users_dal.user_by_key(project.id, parsed.data.script_key).catch(() => null)
  if (!__user) {
    return NextResponse.json(
      models.err_response('No claimed user matches this key in this project', 'NOT_FOUND'),
      { status: 404, headers: hdrs },
    )
  }

  if (parsed.data.note !== undefined) {
    await users_dal.user_update_note(__user.id, parsed.data.note ?? null).catch(() => undefined)
  }
  if (__exp_provided) {
    await users_dal.user_update_expire(__user.id, __exp).catch(() => undefined)
  }

  if (__exp != null && __exp < Math.floor(Date.now() / 1000)) {
    try {
      if (active_session_policy.get_active_session_policy_mode() === 'on') {
        const [__targets] = await Promise.all([
          sessions_dal.sessions_policy_targets_by_user(__user.id, project.id),
          sessions_dal.sessions_force_expire_by_users([__user.id], project.id, 'v8'),
        ])
        await active_session_terminal.dispatch_active_session_terminal({
          project_id: project.id,
          policy    : active_session_policy.administrative_active_session_policy('user_expired'),
          targets   : __targets,
        })
      } else {
        await sessions_dal.sessions_force_expire_by_users([__user.id], project.id)
      }
    } catch (error) {
      console.log('[ - USERS_PATCH - ] active-session sweep failed:', (error as Error).message)
      audit.audit_log({
        event   : 'anomaly.detected',
        metadata: {
          result    : 'users_patch_active_session_sweep_failed',
          reason    : 'user_expired',
          user_id   : __user.id,
          project_id: project.id,
        },
      })
    }
  }

  audit.audit_log({ event: 'user.update', metadata: { project_id: project.id, user_id: __user.id, owner_id: account_id, fields: { note: parsed.data.note !== undefined, expire: __exp_provided } } })

  // - PATCH mutated the row; bust per-project + owner caches before returning. - \\
  void proj_users_cache_invalidate(account_id, project.id)
  void account_details_cache_invalidate(account_id)

  const __refreshed = await users_dal.user_by_id(__user.id).catch(() => __user)
  return NextResponse.json(
    models.ok_response({
      message  : 'User updated',
      user_data: __refreshed ?? __user,
    }),
    { status: 200, headers: hdrs },
  )

}

// !!! DELETE — delete key (unclaimed) or delete user row (claimed) !!! \\

const __delete_schema = z.object({
  script_key: z.string().regex(__key_re),
})

/**
 * @description DELETE /api/v3/projects/:project_uuid/users — delete a key by script_key.
 *   if claimed → users row deleted (cascades via FK).
 *   if unclaimed → unused_keys row deleted.
 * @param {NextRequest} req
 * @param {{ project_uuid: string }} params
 * @returns {Promise<NextResponse>}
 */
export async function handle_users_delete(

  req   : NextRequest,
  params: { project_uuid: string },

): Promise<NextResponse> {

  const ctx = await __bot_gate(req, params.project_uuid, 'users_delete')
  if (!ctx.ok) return ctx.response
  const { account_id, project, hdrs } = ctx

  let body: unknown
  try { body = await req.json() }
  catch { return NextResponse.json(models.err_response('Invalid JSON', 'BAD_REQUEST'), { status: 400, headers: hdrs }) }

  const parsed = __delete_schema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json(models.err_response(parsed.error.issues[0].message, 'VALIDATION'), { status: 422, headers: hdrs })
  }

  const __user = await users_dal.user_by_key(project.id, parsed.data.script_key).catch(() => null)
  if (__user) {
    let __targets: Awaited<ReturnType<typeof sessions_dal.sessions_policy_targets_by_user>> | null = null
    try {
      if (active_session_policy.get_active_session_policy_mode() === 'on') {
        __targets = await sessions_dal.sessions_policy_targets_by_user(__user.id, project.id)
      }
      const __deleted = await users_dal.user_delete_with_session_expiry(__user.id, project.id)
      if (!__deleted.deleted) {
        return NextResponse.json(
          models.err_response('User not found in this project', 'NOT_FOUND'),
          { status: 404, headers: hdrs },
        )
      }
    } catch (error) {
      console.log('[ - USERS_DELETE - ]', (error as Error).message)
      return NextResponse.json(
        models.err_response('Failed to delete user', 'INTERNAL'),
        { status: 500, headers: hdrs },
      )
    }
    if (__targets) {
      await active_session_terminal.dispatch_active_session_terminal({
        project_id: project.id,
        policy    : active_session_policy.administrative_active_session_policy('user_missing'),
        targets   : __targets,
      }).catch(error => {
        console.log('[ - USERS_DELETE - ] terminal delivery failed:', (error as Error).message)
        audit.audit_log({
          event   : 'anomaly.detected',
          metadata: {
            result    : 'users_delete_terminal_delivery_failed',
            user_id   : __user.id,
            project_id: project.id,
          },
        })
      })
    }
    audit.audit_log({ event: 'user.delete', metadata: { project_id: project.id, user_id: __user.id, owner_id: account_id, mode: 'claimed' } })
    // - bust per-project + owner caches; the deleted row must not reappear from cache. - \\
    void proj_users_cache_invalidate(account_id, project.id)
  void account_details_cache_invalidate(account_id)
    return NextResponse.json(
      models.ok_response({ message: 'Deleted user and revoked key' }),
      { status: 200, headers: hdrs },
    )
  }

  // - unclaimed key: project-scoped check then global delete (unused_delete takes only `key`) -\\
  const __unused = await unused_keys.unused_get(parsed.data.script_key, project.id).catch(() => null)
  if (!__unused) {
    return NextResponse.json(
      models.err_response('Key not found in this project', 'NOT_FOUND'),
      { status: 404, headers: hdrs },
    )
  }
  await unused_keys.unused_delete(parsed.data.script_key).catch(e => { console.log('[ - USERS_DELETE_UNUSED - ]', (e as Error).message) })

  audit.audit_log({ event: 'key.revoke', metadata: { project_id: project.id, key: parsed.data.script_key, owner_id: account_id, mode: 'unclaimed' } })

  // - unclaimed keys are part of the cached merged list too — bust both. - \\
  void proj_users_cache_invalidate(account_id, project.id)
  void account_details_cache_invalidate(account_id)

  return NextResponse.json(
    models.ok_response({ message: 'Deleted unclaimed key' }),
    { status: 200, headers: hdrs },
  )

}

// !!! GET — user list for this project (cached, optionally paginated) !!! \\

/**
 * @description GET /api/v3/projects/:project_uuid/users — user list for a single project.
 *
 *   Pagination semantics (per user request):
 *     - NO `?limit=` param  → return ALL users; envelope has NO `offset`/`next_offset` fields.
 *     - `?limit=N` (1-500)  → slice with `?offset=` (default 0); envelope includes `limit`,
 *                              `offset`, `next_offset` (or null when last page).
 *
 *   Caching: per-project Redis key `proj:users:project:v2:{uuid}` (v2 namespace bumped after the
 *   user_row → user_row_slim trim to auto-invalidate old full-shape entries). single_flight
 *   stampede protection + 180s stale-on-error fallback. invalidated by every user mutation in
 *   this file (POST/PATCH/DELETE) + the user_actions / bot_users / users_manage controllers.
 *   cache holds the full unsliced slim-row list so paginated calls slice post-cache (no extra DB hit).
 *
 * @param {NextRequest} req
 * @param {{ project_uuid: string }} params
 * @returns {Promise<NextResponse>}
 */
export async function handle_users_get_list(

  req   : NextRequest,
  params: { project_uuid: string },

): Promise<NextResponse> {

  const ctx = await __bot_gate(req, params.project_uuid, 'users_list')
  if (!ctx.ok) return ctx.response
  const { project, hdrs } = ctx

  const __url       = req.nextUrl ?? new URL(req.url)
  const __limit_raw = __url.searchParams.get('limit')
  const __no_limit  = __limit_raw === null || __limit_raw === ''

  // - get-or-load the slim per-project user list. cache holds the same shape (v2 key bumped to    - \\
  // - auto-invalidate old full-row entries). uses the slim DAL so sensitive columns (fingerprint, - \\
  // - HWID/IP hash, unban_token, reward linkage, discord profile cache) never leave the DB.        - \\
  let __all: users_dal.user_row_slim[] = []
  try {
    __all = await proj_users_project_get_or_load(
      project.id,
      () => users_dal.users_by_project_slim(project.id, 100_000, 0),
    )
  } catch (e) {
    console.log('[ - USERS_GET_LIST - ]', (e as Error).message)
    return NextResponse.json(models.err_response('Failed to list users', 'INTERNAL'), { status: 500, headers: hdrs })
  }

  if (__no_limit) {
    // - no limit param → return everything; minimal envelope, no pagination metadata. - \\
    return NextResponse.json(
      models.ok_response({ users: __all, total: __all.length }),
      { status: 200, headers: hdrs },
    )
  }

  // - explicit ?limit= → paginate post-cache. clamp [1, 500] (raised from 200 — caller has - \\
  // - already opted in to bounded pages, larger windows are fine). offset defaults to 0.    - \\
  const __limit  = Math.min(Math.max(parseInt(__limit_raw, 10) || 50, 1), 500)
  const __offset = Math.max(parseInt(__url.searchParams.get('offset') ?? '0', 10) || 0, 0)
  const __page   = __all.slice(__offset, __offset + __limit)
  const __next   = (__offset + __limit) < __all.length ? __offset + __limit : null

  return NextResponse.json(
    models.ok_response({
      users      : __page,
      total      : __all.length,
      limit      : __limit,
      offset     : __offset,
      next_offset: __next,
    }),
    { status: 200, headers: hdrs },
  )

}
