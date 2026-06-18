import { NextRequest }              from 'next/server'
import { handle_restore_version }  from '@/controller/v3/projects/v3.script_versions.controller'

export async function POST(
  req: NextRequest,
  ctx: { params: Promise<{ project_uuid: string; script_uuid: string; version_id: string }> },
) {
  return handle_restore_version(req, await ctx.params)
}
