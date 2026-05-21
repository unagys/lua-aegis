import { NextRequest }             from 'next/server'
import { handle_v9_auth_start }    from '@/controller/v9/v9.auth_start.controller'

export async function GET(
  req: NextRequest,
  ctx: { params: Promise<{ session: string }> },
) {
  return handle_v9_auth_start(req, await ctx.params)
}
