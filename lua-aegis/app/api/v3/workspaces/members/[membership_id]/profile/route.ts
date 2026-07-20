import { NextRequest }                                    from 'next/server'
import { handle_workspace_member_profile_update }          from '@/controller/v3/workspaces/v3.workspace_member_profile.controller'

export async function PATCH(
  req: NextRequest,
  ctx: { params: Promise<{ membership_id: string }> },
) {
  return handle_workspace_member_profile_update(req, await ctx.params)
}
