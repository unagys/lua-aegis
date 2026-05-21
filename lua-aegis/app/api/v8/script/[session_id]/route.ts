import { NextRequest }            from 'next/server'
import { handle_script_serve }   from '@/controller/v8/v8.script_serve.controller'

export async function GET(
  req: NextRequest,
  ctx: { params: Promise<{ session_id: string }> },
) {
  return handle_script_serve(req, await ctx.params)
}
