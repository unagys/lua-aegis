import { NextRequest }              from 'next/server'
import { handle_project_stats }    from '@/controller/v3/projects/v3.project_stats.controller'

export async function GET(
  req: NextRequest,
  ctx: { params: Promise<{ project_uuid: string }> },
) {
  return handle_project_stats(req, await ctx.params)
}
