import { NextRequest }                from 'next/server'
import { handle_v9_script_serve }     from '@/controller/v9/v9.script_serve.controller'

export async function GET(
  req: NextRequest,
  ctx: { params: Promise<{ session_id: string }> },
) {
  return handle_v9_script_serve(req, await ctx.params)
}
