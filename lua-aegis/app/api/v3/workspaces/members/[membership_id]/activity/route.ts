import { NextRequest }                             from 'next/server'
import { handle_workspace_member_activity }         from '@/controller/v3/workspaces/v3.workspace_member_profile.controller'

export async function GET(
  req: NextRequest,
  ctx: { params: Promise<{ membership_id: string }> },
) {
  return handle_workspace_member_activity(req, await ctx.params)
}
