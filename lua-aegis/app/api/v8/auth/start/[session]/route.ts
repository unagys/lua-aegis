import { NextRequest }               from 'next/server'
import { handle_auth_start }         from '@/controller/v8/v8.auth_start.controller'

export async function GET(
  req : NextRequest,
  ctx : { params: Promise<{ session: string }> },
) {
  return handle_auth_start(req, await ctx.params)
}
