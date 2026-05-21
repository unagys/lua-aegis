import { NextRequest }            from 'next/server'
import { handle_loader_serve }   from '@/controller/v4/v4.loader_serve.controller'

export async function GET(
  req: NextRequest,
  ctx: { params: Promise<{ script_id: string }> },
) {
  return handle_loader_serve(req, await ctx.params)
}
