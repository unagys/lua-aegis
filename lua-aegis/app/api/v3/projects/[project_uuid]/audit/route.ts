import { NextRequest }                   from 'next/server'
import { handle_project_audit }          from '@/controller/v3/projects/v3.project_audit.controller'

export async function GET(
  req: NextRequest,
  ctx: { params: Promise<{ project_uuid: string }> },
) {
  return handle_project_audit(req, await ctx.params)
}
