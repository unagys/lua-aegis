import { NextRequest }                       from 'next/server'
import { handle_project_analytics }          from '@/controller/v3/projects/v3.project_analytics.controller'

export async function GET(
  req: NextRequest,
  ctx: { params: Promise<{ project_uuid: string }> },
) {
  return handle_project_analytics(req, await ctx.params)
}
