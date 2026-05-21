import { NextRequest }              from 'next/server'
import { handle_script_restart }    from '@/controller/v3/projects/v3.script_restart.controller'

export async function POST(
  req: NextRequest,
  ctx: { params: Promise<{ project_uuid: string; script_uuid: string }> },
) {
  return handle_script_restart(req, await ctx.params)
}
