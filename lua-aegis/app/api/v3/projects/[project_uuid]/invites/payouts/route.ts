import { NextRequest }                    from 'next/server'
import { handle_invite_payout_settle }    from '@/controller/v3/invites/v3.invite_config.controller'

export async function PATCH(
  req: NextRequest,
  ctx: { params: Promise<{ project_uuid: string }> },
) {
  return handle_invite_payout_settle(req, await ctx.params)
}
