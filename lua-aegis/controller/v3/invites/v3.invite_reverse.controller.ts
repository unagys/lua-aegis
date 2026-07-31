import { NextRequest, NextResponse } from 'next/server'
import { z }                          from 'zod'
import { api_key_gate }               from '@core/security/apiKeyAuth'
import * as middleware                from '@core/security/requestGuard'
import * as projects                  from '@core/database/dal/projects'
import * as models                    from '@/models'
import { reverse_invite }             from '@/controller/v3/invites/_invite_common'

// - bot-facing reversal: the user-bot reports when an invited account leaves or is banned, and we take - \\
// - the inviter's reward back. this is the half migration 125 never had — 'reversed' existed as a       - \\
// - status that nothing wrote, so join-then-leave farming was free.                                     - \\
// -                                                                                                      - \\
// - idempotent by construction (the RPC no-ops on an already-reversed row), so Discord delivering the     - \\
// - same event twice is harmless and the bot never needs to dedupe.                                       - \\

const __discord_id_re = /^\d{17,20}$/

const __reverse_schema = z.object({
  invitee_discord_id: z.string().regex(__discord_id_re),
  reason            : z.enum(['left_guild', 'banned', 'key_revoked', 'manual']),
})

/**
 * @description POST /api/v3/projects/:project_uuid/invites/reverse — reverse a qualified invite.
 * @param {NextRequest}                req
 * @param {{ project_uuid: string }}   params
 * @returns {Promise<NextResponse>}
 */
export async function handle_invite_reverse(req: NextRequest, params: { project_uuid: string }): Promise<NextResponse> {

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

  const parsed = __reverse_schema.safeParse(body)
  if (!parsed.success) return NextResponse.json(models.err_response(parsed.error.issues[0].message, 'VALIDATION'), { status: 422, headers: hdrs })

  const result = await reverse_invite(project.id, parsed.data.invitee_discord_id, parsed.data.reason)
  if (!result) {
    return NextResponse.json(
      models.err_response('Invite reversal could not be persisted', 'INTERNAL_ERROR'),
      { status: 500, headers: hdrs },
    )
  }

  return NextResponse.json(models.ok_response({ accepted: true }), { headers: hdrs })

}
