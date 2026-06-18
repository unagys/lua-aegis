import { NextRequest }            from 'next/server'
import { handle_list_versions }  from '@/controller/v3/projects/v3.script_versions.controller'

export async function GET(
  req: NextRequest,
  ctx: { params: Promise<{ project_uuid: string; script_uuid: string }> },
) {
  return handle_list_versions(req, await ctx.params)
}
