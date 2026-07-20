import { NextRequest }                                    from 'next/server'
import { handle_workspace_member_avatar_set,
         handle_workspace_member_avatar_delete }          from '@/controller/v3/workspaces/v3.workspace_member_profile.controller'

export async function POST(
  req: NextRequest,
  ctx: { params: Promise<{ membership_id: string }> },
) {
  return handle_workspace_member_avatar_set(req, await ctx.params)
}

export async function DELETE(
  req: NextRequest,
  ctx: { params: Promise<{ membership_id: string }> },
) {
  return handle_workspace_member_avatar_delete(req, await ctx.params)
}
