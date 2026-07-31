import { NextRequest }               from 'next/server'
import { handle_script_analytics }  from '@/controller/v3/projects/v3.script_analytics.controller'

export async function GET(
  req: NextRequest,
  ctx: { params: Promise<{ project_uuid: string; script_uuid: string }> },
) {
  return handle_script_analytics(req, await ctx.params)
}
