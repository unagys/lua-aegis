import { NextRequest }          from 'next/server'
import { handle_bot_redeem }   from '@/controller/v3/projects/v3.bot_users.controller'

export async function POST(
  req: NextRequest,
  ctx: { params: Promise<{ project_uuid: string }> },
) {
  return handle_bot_redeem(req, await ctx.params)
}
