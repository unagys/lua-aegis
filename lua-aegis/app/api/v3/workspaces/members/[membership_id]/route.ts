import { NextRequest }                          from 'next/server'
import { handle_workspace_member_delete,
         handle_workspace_member_update }       from '@/controller/v3/workspaces/v3.workspace_members.controller'

export async function PATCH(
  req: NextRequest,
  ctx: { params: Promise<{ membership_id: string }> },
) {
  return handle_workspace_member_update(req, await ctx.params)
}

export async function DELETE(
  req: NextRequest,
  ctx: { params: Promise<{ membership_id: string }> },
) {
  return handle_workspace_member_delete(req, await ctx.params)
}
