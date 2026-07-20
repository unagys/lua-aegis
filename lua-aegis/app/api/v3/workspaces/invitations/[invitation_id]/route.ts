import { NextRequest }                            from 'next/server'
import { handle_workspace_invitation_delete }    from '@/controller/v3/workspaces/v3.workspace_invitations.controller'

export async function DELETE(
  req: NextRequest,
  ctx: { params: Promise<{ invitation_id: string }> },
) {
  return handle_workspace_invitation_delete(req, await ctx.params)
}
