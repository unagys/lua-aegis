import { NextRequest }           from 'next/server'
import { handle_loader_serve }  from '@/controller/v8/v8.loader_serve.controller'

export async function GET(
  req: NextRequest,
  ctx: { params: Promise<{ hash: string }> },
) {
  return handle_loader_serve(req, await ctx.params)
}
