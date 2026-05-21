import { NextRequest }              from 'next/server'
import { handle_download_loader }  from '@/controller/v3/projects/v3.script_loader.controller'

export async function GET(
  req: NextRequest,
  ctx: { params: Promise<{ project_uuid: string; script_uuid: string }> },
) {
  return handle_download_loader(req, await ctx.params)
}
