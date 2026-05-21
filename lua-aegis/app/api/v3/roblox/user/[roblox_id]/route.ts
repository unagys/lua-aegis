import { NextRequest }            from 'next/server'
import { handle_roblox_user }     from '@/controller/v3/roblox/v3.roblox_user.controller'

export async function GET(
  req: NextRequest,
  ctx: { params: Promise<{ roblox_id: string }> },
) {
  return handle_roblox_user(req, await ctx.params)
}
