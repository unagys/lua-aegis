import { NextRequest }                     from 'next/server'
import { handle_delete_script,
         handle_patch_script }            from '@/controller/v3/projects/v3.script_manage.controller'

export async function DELETE(
  req: NextRequest,
  ctx: { params: Promise<{ project_uuid: string; script_uuid: string }> },
) {
  return handle_delete_script(req, await ctx.params)
}

export async function PATCH(
  req: NextRequest,
  ctx: { params: Promise<{ project_uuid: string; script_uuid: string }> },
) {
  return handle_patch_script(req, await ctx.params)
}
