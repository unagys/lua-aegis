import { NextRequest }              from 'next/server'
import { handle_discord_user }      from '@/controller/v3/discord/v3.discord_user.controller'

export async function GET(
  req: NextRequest,
  ctx: { params: Promise<{ discord_id: string }> },
) {
  return handle_discord_user(req, await ctx.params)
}
