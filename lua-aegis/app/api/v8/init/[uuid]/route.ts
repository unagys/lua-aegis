import { NextRequest }          from 'next/server'
import { handle_init_serve }   from '@/controller/v8/v8.init_serve.controller'

export async function GET(
  req: NextRequest,
  ctx: { params: Promise<{ uuid: string }> },
) {
  return handle_init_serve(req, await ctx.params)
}
