import { NextRequest, NextResponse } from 'next/server'
import { handle_v9_auth_start }    from '@/controller/v9/v9.auth_start.controller'
import { handle_a7mc_start }       from '@/controller/v9/v9.a7mc.controller'
import { a7mc_request_allowed }    from '@core/auth/a7mc_config'

export async function GET(
  req: NextRequest,
  ctx: { params: Promise<{ session: string }> },
) {
  return handle_v9_auth_start(req, await ctx.params)
}

export async function POST(
  req: NextRequest,
  ctx: { params: Promise<{ session: string }> },
) {
  if (!a7mc_request_allowed(req)) return new NextResponse(null, { status: 405, headers: { Allow: 'GET' } })
  const { session } = await ctx.params
  return handle_a7mc_start(req, session)
}
