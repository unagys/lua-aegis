import { NextRequest }             from 'next/server'
import { handle_invite_overview }  from '@/controller/v3/invites/v3.invite_config.controller'

export async function GET(
  req: NextRequest,
  ctx: { params: Promise<{ project_uuid: string }> },
) {
  return handle_invite_overview(req, await ctx.params)
}
