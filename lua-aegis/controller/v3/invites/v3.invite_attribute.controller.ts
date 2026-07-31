import { NextRequest, NextResponse } from 'next/server'
import { z }                          from 'zod'
import { api_key_gate }               from '@core/security/apiKeyAuth'
import * as middleware                from '@core/security/requestGuard'
import * as projects                  from '@core/database/dal/projects'
import * as users_dal                 from '@core/database/dal/users'
import * as models                    from '@/models'
import { invite_config_get }          from '@core/database/dal/invite_configs'
import { invite_attribution_open }    from '@core/database/dal/invite_attributions'
import { invite_link_by_code }        from '@core/database/dal/invite_links'
import { invite_account_old_enough }  from '@/lib/invite/config'
import { qualify_invite }             from '@/controller/v3/invites/_invite_common'

// - bot-facing attribution: the user-bot's join-diff resolved who invited a freshly-joined member and    - \\
// - POSTs it here. we open a set-once pending attribution after the anti-abuse gates, and — for a         - \\
// - join-mode config — qualify immediately. redeem / exec modes qualify later from their own triggers.    - \\

const __discord_id_re = /^\d{17,20}$/

const __attribute_schema = z.object({
  invitee_discord_id: z.string().regex(__discord_id_re),
  invite_code       : z.string().min(1).max(32),
})

/**
 * @description POST /api/v3/projects/:project_uuid/invites/attribute — record who invited a new member.
 *   fail-closed anti-abuse: self-invite rejected, invitee must be a new (never-whitelisted) account, and
 *   must clear the min-account-age gate. all "not eligible" outcomes return ok with attributed:false so
 *   the bot never retries a legitimately-skipped join.
 * @param {NextRequest} req
 * @param {{ project_uuid: string }} params
 * @returns {Promise<NextResponse>}
 */
export async function handle_invite_attribute(req: NextRequest, params: { project_uuid: string }): Promise<NextResponse> {

  const gate = await api_key_gate(req, 'invite_attribute')
  if (!gate.ok) return gate.response
  const { account, hdrs } = gate

  const project = await projects.project_by_id(params.project_uuid, account.id).catch(() => null)
  if (!project) return NextResponse.json(models.err_response('Project not found', 'NOT_FOUND'), { status: 404, headers: hdrs })

  const guard = middleware.guard_request(req, { require_json: true })
  if (!guard.ok) return NextResponse.json(models.err_response(guard.error, 'BAD_REQUEST'), { status: 400, headers: hdrs })

  let body: unknown
  try { body = await req.json() }
  catch { return NextResponse.json(models.err_response('Invalid JSON', 'BAD_REQUEST'), { status: 400, headers: hdrs }) }

  const parsed = __attribute_schema.safeParse(body)
  if (!parsed.success) return NextResponse.json(models.err_response(parsed.error.issues[0].message, 'VALIDATION'), { status: 422, headers: hdrs })

  const { invitee_discord_id, invite_code } = parsed.data

  const cfg = await invite_config_get(project.id).catch(() => null)
  if (!cfg || !cfg.enabled) return NextResponse.json(models.ok_response({ attributed: false, reason: 'disabled' }), { headers: hdrs })

  // - resolve the inviter from the used invite code. the owner mapping lives server-side in            - \\
  // - invite_links, so the bot can never spoof an inviter — an unknown / cross-project code is skipped. - \\
  const link = await invite_link_by_code(invite_code).catch(() => null)
  if (!link || link.project_id !== project.id) {
    return NextResponse.json(models.ok_response({ attributed: false, reason: 'untracked_invite' }), { headers: hdrs })
  }
  const inviter_discord_id = link.owner_discord_id

  // - self-invite: an alt can't credit its own main. - \\
  if (invitee_discord_id === inviter_discord_id) {
    return NextResponse.json(models.ok_response({ attributed: false, reason: 'self_invite' }), { headers: hdrs })
  }

  // - too-fresh account gate (server-time snowflake age) — the cheapest alt-farm deterrent. - \\
  if (!invite_account_old_enough(invitee_discord_id, cfg.min_invitee_account_age_days)) {
    return NextResponse.json(models.ok_response({ attributed: false, reason: 'account_too_new' }), { headers: hdrs })
  }

  // - invitee must be new to the project: an account that already holds a key here isn't a fresh invite. - \\
  const existing = await users_dal.user_by_discord(project.id, invitee_discord_id).catch(() => null)
  if (existing) {
    return NextResponse.json(models.ok_response({ attributed: false, reason: 'already_member' }), { headers: hdrs })
  }

  const opened = await invite_attribution_open({
    project_id        : project.id,
    invitee_discord_id,
    inviter_discord_id,
    invite_code,
  }).catch(() => false)

  // - join-mode configs pay out the moment the attribution exists. redeem / exec modes wait for their    - \\
  // - own trigger — this call is a no-op for them.                                                        - \\
  // - awaited, not fire-and-forget: a qualify that throws used to disappear into an unhandled rejection  - \\
  // - and the inviter silently never got paid. join mode has no visitor context, so no identity is passed - \\
  // - and the cluster cap sits this one out by design.                                                    - \\
  if (opened) await qualify_invite(project.id, invitee_discord_id, 'join')

  return NextResponse.json(models.ok_response({ attributed: opened }), { headers: hdrs })

}
