import { NextRequest, NextResponse }       from 'next/server'
import { api_key_gate }                     from '@core/security/apiKeyAuth'
import * as projects                        from '@core/database/dal/projects'
import * as users_dal                       from '@core/database/dal/users'
import * as models                          from '@/models'
import { make_endpoint_cache }              from '@core/cache/_simple_endpoint_cache'

// - cache by owner_id · 60s TTL · invalidate when project add/delete or script add/delete or user - \\
// - count changes (v1: TTL-only, no explicit invalidation). bot polls this from /set_panel.        - \\
const __me_projects_cache = make_endpoint_cache('me:projects:owner', 60)

// - bot-facing /me endpoints — current account + project list, scoped by bearer api_key. - \\
// - used by lua-aegis-user-bot for /login validation + /set_panel project picker.        - \\

/**
 * @description GET /api/v3/me/account
 *   returns the account row resolved from the bearer api_key. used by /login to confirm validity + show username.
 * @param {NextRequest} req
 * @returns {NextResponse} 200 { account } | 401 | 429
 */
export async function handle_me_account(req: NextRequest): Promise<NextResponse> {

  const gate = await api_key_gate(req, 'me_account')
  if (!gate.ok) return gate.response
  const { account, hdrs } = gate

  return NextResponse.json(
    models.ok_response({
      account: {
        id            : account.id,
        discord_id    : account.discord_id,
        username      : account.username,
        plan          : account.plan,
        server_region : account.server_region,
        reg_date_unix : account.reg_date_unix,
      },
    }),
    { status: 200, headers: hdrs },
  )

}

/**
 * @description GET /api/v3/me/projects
 *   returns the projects (with scripts) owned by the account resolved from the bearer api_key.
 *   used by the bot's /set_panel project + script select-menus.
 * @param {NextRequest} req
 * @returns {NextResponse} 200 { projects } | 401 | 429 | 500
 */
export async function handle_me_projects(req: NextRequest): Promise<NextResponse> {

  const gate = await api_key_gate(req, 'me_projects')
  if (!gate.ok) return gate.response
  const { account, hdrs } = gate

  // !!! cache lookup !!! \\
  const __cached = await __me_projects_cache.get(account.id)
  if (__cached) {
    return NextResponse.json(
      models.ok_response({ projects: __cached as unknown[] }),
      { status: 200, headers: hdrs },
    )
  }

  let rows
  try {
    rows = await projects.projects_by_owner(account.id)
  } catch (e) {
    console.log('[ - ME_PROJECTS - ] fetch failed:', (e as Error).message)
    return NextResponse.json(
      models.err_response('Failed to load projects', 'INTERNAL'),
      { status: 500, headers: hdrs },
    )
  }

  // - per-project user counts. claim-table only (matches the dashboard's "active users" metric        - \\
  // -  used in users_count_for_project); pre-whitelisted unused_keys are NOT included. owner usually   - \\
  // -  has ≤5 projects so N parallel counts is cheap. failure on any one count falls back to undefined - \\
  // -  so the picker shows '?' for just that project instead of failing the whole endpoint.            - \\
  const __counts = await Promise.all(
    rows.map(p => users_dal.users_count_for_project(p.id).catch(() => undefined)),
  )

  const __out = rows.map((p, i) => ({
    uuid       : p.id,
    name       : p.name,
    description: p.description,
    user_count : __counts[i],
    scripts    : (p.scripts ?? []).map(s => ({
      uuid   : s.id,
      name   : s.name,
      version: s.version,
    })),
  }))

  await __me_projects_cache.seed(account.id, __out)

  return NextResponse.json(
    models.ok_response({ projects: __out }),
    { status: 200, headers: hdrs },
  )

}
