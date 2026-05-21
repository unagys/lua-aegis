import { NextRequest }                    from 'next/server'
import { handle_get_project,
         handle_patch_project,
         handle_delete_project }         from '@/controller/v3/projects/v3.projects_detail.controller'

export async function GET(
  req: NextRequest,
  ctx: { params: Promise<{ project_uuid: string }> },
) {
  return handle_get_project(req, await ctx.params)
}

export async function PATCH(
  req: NextRequest,
  ctx: { params: Promise<{ project_uuid: string }> },
) {
  return handle_patch_project(req, await ctx.params)
}

export async function DELETE(
  req: NextRequest,
  ctx: { params: Promise<{ project_uuid: string }> },
) {
  return handle_delete_project(req, await ctx.params)
}
