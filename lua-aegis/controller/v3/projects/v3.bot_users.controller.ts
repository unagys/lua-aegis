import { NextRequest, NextResponse }  from 'next/server'
import { z }                          from 'zod'
import { api_key_gate }               from '@core/security/apiKeyAuth'
import { discord_user_lookup }        from '@/controller/v3/discord/v3.discord_user.controller'
import * as middleware                from '@core/security/requestGuard'
import * as projects                  from '@core/database/dal/projects'
import * as unused_keys               from '@core/database/dal/unused_keys'
import * as users_dal                 from '@core/database/dal/users'
import * as audit                     from '@core/logger/audit'
import { proj_users_cache_invalidate }  from '@core/cache/projects_users_cache'
import { account_details_cache_invalidate } from '@core/cache/account_details_cache'
import * as models                    from '@/models'
import { qualify_invite }             from '@/controller/v3/invites/_invite_common'
import type { account_record }        from '@core/database/dal/accounts'
import type { project_with_scripts }  from '@core/database/dal/projects'
// - bot-facing user-management endpoints — only redeem-key remains here. whitelist / mass / unwhitelist - \\
// - were dropped in favor of the v3 redesign at /users (POST/PATCH/DELETE) and /users/{id}/{ban,unban}, - \\
// - all of which live in v3.user_lookup.controller.ts (identifier-flex, dual-auth).                     - \\

// !!! SHARED HELPERS !!! \\

const __discord_id_re = /^\d{6,20}$/

interface __ctx_ok {
  ok      : true
  account : account_record
  project : project_with_scripts
  hdrs    : Record<string, string>
}

interface __ctx_err {
  ok      : false
  response: NextResponse
}

/**
 * @description bearer api_key gate + project ownership check. used by all routes in this controller.
 * @param {NextRequest} req
 * @param {string}      project_uuid
 * @param {string}      bucket - rate-limit bucket label
 * @returns {Promise<__ctx_ok | __ctx_err>}
 */
async function __bot_gate(

  req         : NextRequest,
  project_uuid: string,
  bucket      : string,

): Promise<__ctx_ok | __ctx_err> {

  const gate = await api_key_gate(req, bucket)
  if (!gate.ok) return gate
  const { account, hdrs } = gate

  const project = await projects.project_by_id(project_uuid, account.id).catch(() => null)
  if (!project) {
    return {
      ok      : false,
      response: NextResponse.json(
        models.err_response('Project not found', 'NOT_FOUND'),
        { status: 404, headers: hdrs },
      ),
    }
  }

  return { ok: true, account, project, hdrs }

}

// !!! 1. REDEEM KEY (panel button) !!! \\

const __redeem_schema = z.object({
  discord_id: z.string().regex(__discord_id_re),
  key       : z.string().min(8).max(64),
})

/**
 * @description POST /api/v3/projects/:project_uuid/users/redeem
 *   redeems a key for a discord user. if the key is still in unused_keys, it is moved directly to users
 *   (status='no_hwid'). if the key is already in users with no discord_id, binds discord_id on the row.
 *   rejects if discord_id already has a key in this project, or if the key belongs to someone else.
 * @param {NextRequest} req
 * @param {{ project_uuid: string }} params
 * @returns {Promise<NextResponse>} 200 { redeemed } | 4xx
 */
export async function handle_bot_redeem(
  req   : NextRequest,
  params: { project_uuid: string },
): Promise<NextResponse> {

  const ctx = await __bot_gate(req, params.project_uuid, 'bot_redeem')
  if (!ctx.ok) return ctx.response
  const { account, project, hdrs } = ctx

  const guard = middleware.guard_request(req, { require_json: true })
  if (!guard.ok) {
    return NextResponse.json(models.err_response(guard.error, 'BAD_REQUEST'), { status: 400, headers: hdrs })
  }

  let body: unknown
  try { body = await req.json() }
  catch { return NextResponse.json(models.err_response('Invalid JSON', 'BAD_REQUEST'), { status: 400, headers: hdrs }) }

  const parsed = __redeem_schema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json(models.err_response(parsed.error.issues[0].message, 'VALIDATION'), { status: 422, headers: hdrs })
  }

  const { discord_id, key } = parsed.data

  // - when allow_multiple_keys is on, a user may hold several keys — skip the 1-discord-per-project   - \\
  // - gate so they can redeem more.                                                                   - \\
  const __allow_multi = project.settings?.allow_multiple_keys ?? false

  // - enforce 1 discord per project before attempting any key lookup. CRITICAL: distinguish DB error  - \\
  // - from "row not found" — swallowing a transient Supabase error here lets a whitelisted user fall  - \\
  // - through to the "Invalid key" branch below, telling them their key is bad when actually the      - \\
  // - lookup just failed. surface a 500 instead so the client can retry.                              - \\
  if (!__allow_multi) {
    let existing_user: users_dal.user_row | null
    try {
      existing_user = await users_dal.user_by_discord(project.id, discord_id)
    } catch (e) {
      console.log('[ - BOT_REDEEM - ] user_by_discord failed:', (e as Error).message)
      return NextResponse.json(
        models.err_response('Failed to check existing whitelist — please try again', 'INTERNAL'),
        { status: 500, headers: hdrs },
      )
    }
    if (existing_user) {
      return NextResponse.json(
        models.err_response('This Discord user already has a key in this project', 'ALREADY_HAS_KEY'),
        { status: 409, headers: hdrs },
      )
    }
  }

  // - resolve Discord username + avatar server-side (cached). bot no longer pass-throughs these on -\\
  // -  the request body — the dashboard owns the lookup so callers don't need DISCORD_BOT_TOKEN.    -\\
  // - non-critical metadata: safe to swallow (rows insert with null username + avatar, dashboard's   -\\
  // -  __fetch_dc_avatars batches them on first render).                                              -\\
  const __dc = await discord_user_lookup(discord_id).catch(() => null)

  // - path A: key is in unused_keys (most common — unredeemed key being claimed for the first time). - \\
  // - same DB-error rule as user_by_discord: throw → 500. swallowing here would silently skip path A  - \\
  // - and fall to path B with a stale "not found" verdict.                                            - \\
  let unclaimed: Awaited<ReturnType<typeof unused_keys.unused_get>>
  try {
    unclaimed = await unused_keys.unused_get(key, project.id)
  } catch (e) {
    console.log('[ - BOT_REDEEM - ] unused_get failed:', (e as Error).message)
    return NextResponse.json(
      models.err_response('Failed to look up key — please try again', 'INTERNAL'),
      { status: 500, headers: hdrs },
    )
  }
  if (unclaimed) {

    // - reject if expired - \\
    const __now_s = Math.floor(Date.now() / 1000)
    if (unclaimed.key_expire != null && unclaimed.key_expire < __now_s) {
      return NextResponse.json(
        models.err_response('Key has expired', 'EXPIRED'),
        { status: 410, headers: hdrs },
      )
    }

    let redeemed_user: users_dal.user_row
    try {
      redeemed_user = await users_dal.user_redeem_key({
        project_id      : unclaimed.project_id,
        script_id       : unclaimed.script_id,
        user_key        : unclaimed.key,
        discord_id,
        discord_username: __dc?.username   ?? null,
        discord_avatar  : __dc?.avatar_url ?? null,
        key_note        : unclaimed.key_note,
        key_expire      : unclaimed.key_expire ?? null,
      })
    } catch (e) {
      console.log('[ - BOT_REDEEM - ] redeem insert failed:', (e as Error).message)
      return NextResponse.json(models.err_response('Failed to redeem key', 'INTERNAL'), { status: 500, headers: hdrs })
    }

    // - best-effort delete from unused_keys now that it lives in users - \\
    void unused_keys.unused_delete(unclaimed.key).catch(() => {})

    await Promise.all([
      proj_users_cache_invalidate(account.id, project.id),
      account_details_cache_invalidate(account.id),
    ])

    audit.audit_log({
      event   : 'auth.whitelist_init',
      metadata: { mode: 'bot_redeem', stage: 'unclaimed_claim', project_id: project.id, discord_id, owner_id: account.id },
    })

    // - invite rewards: a fresh whitelist redeem is the qualify trigger for redeem-mode configs. - \\
    // - the HWID is the anti-alt signal the cluster cap counts on. it is null until the first        - \\
    // - execution binds it, so it only bites in redeem_exec mode — which is exactly the mode an      - \\
    // - owner picks when they care. awaited so a failure logs instead of vanishing.                   - \\
    await qualify_invite(project.id, discord_id, 'redeem', { visitor_hash: redeemed_user.fingerprint ?? null })

    return NextResponse.json(
      models.ok_response({
        redeemed  : true,
        stage     : 'unclaimed_claim',
        user_id   : redeemed_user.id,
        key       : redeemed_user.user_key,
        key_note  : redeemed_user.key_note  ?? null,
        key_expire: redeemed_user.key_expire ?? null,
      }),
      { status: 200, headers: hdrs },
    )
  }

  // - path B: key already in users — bind discord_id if it has none. ditto: DB error → 500, not       - \\
  // - "Invalid key". the typed key may be perfectly valid; the lookup is what failed.                  - \\
  let claimed_user: users_dal.user_row | null
  try {
    claimed_user = await users_dal.user_by_key(project.id, key)
  } catch (e) {
    console.log('[ - BOT_REDEEM - ] user_by_key failed:', (e as Error).message)
    return NextResponse.json(
      models.err_response('Failed to look up key — please try again', 'INTERNAL'),
      { status: 500, headers: hdrs },
    )
  }
  if (!claimed_user) {
    return NextResponse.json(
      models.err_response('Invalid key', 'NOT_FOUND'),
      { status: 404, headers: hdrs },
    )
  }

  if (claimed_user.discord_id && claimed_user.discord_id !== discord_id) {
    return NextResponse.json(
      models.err_response('Key already bound to a different Discord user', 'ALREADY_BOUND'),
      { status: 409, headers: hdrs },
    )
  }

  if (claimed_user.discord_id === discord_id) {
    return NextResponse.json(
      models.ok_response({
        redeemed  : true,
        stage     : 'noop',
        user_id   : claimed_user.id,
        key       : claimed_user.user_key,
        key_note  : claimed_user.key_note  ?? null,
        key_expire: claimed_user.key_expire ?? null,
      }),
      { status: 200, headers: hdrs },
    )
  }

  // - bind discord_id on a claimed key that has none. discord username/avatar come from the cached -\\
  // -  server-side lookup; null entries skip the update column entirely so we don't overwrite       -\\
  // -  whatever was previously written when the cache misses.                                       -\\
  const __sb = (await import('@core/database/supabase')).get_supabase()
  const __patch: Record<string, string | null> = { discord_id }
  if (__dc?.username)   __patch.discord_username = __dc.username
  if (__dc?.avatar_url) __patch.discord_avatar   = __dc.avatar_url
  const { error } = await __sb
    .from('users')
    .update(__patch)
    .eq('id', claimed_user.id)

  if (error) {
    console.log('[ - BOT_REDEEM - ] users update failed:', error.message)
    return NextResponse.json(models.err_response('Failed to redeem key', 'INTERNAL'), { status: 500, headers: hdrs })
  }

  await Promise.all([
    proj_users_cache_invalidate(account.id, project.id),
    account_details_cache_invalidate(account.id),
  ])

  audit.audit_log({
    event   : 'auth.whitelist_init',
    metadata: { mode: 'bot_redeem', stage: 'claimed_bind', project_id: project.id, user_id: claimed_user.id, discord_id, owner_id: account.id },
  })

  // - invite rewards: binding a key to a discord id also counts as the redeem qualify trigger. - \\
  await qualify_invite(project.id, discord_id, 'redeem', { visitor_hash: claimed_user.fingerprint ?? null })

  return NextResponse.json(
    models.ok_response({
      redeemed  : true,
      stage     : 'claimed_bind',
      user_id   : claimed_user.id,
      key       : claimed_user.user_key,
      key_note  : claimed_user.key_note  ?? null,
      key_expire: claimed_user.key_expire ?? null,
    }),
    { status: 200, headers: hdrs },
  )

}
