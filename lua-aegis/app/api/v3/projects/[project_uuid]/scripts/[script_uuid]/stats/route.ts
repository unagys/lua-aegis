import { NextRequest }             from 'next/server'
import { handle_script_stats }    from '@/controller/v3/projects/v3.script_stats.controller'

export async function GET(
  req: NextRequest,
  ctx: { params: Promise<{ project_uuid: string; script_uuid: string }> },
) {
  return handle_script_stats(req, await ctx.params)
}
