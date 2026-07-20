import { NextRequest }                              from 'next/server'
import { handle_collaboration_invitation_accept,
         handle_collaboration_invitation_decline,
         handle_collaboration_invitation_get }      from '@/controller/v3/workspaces/v3.collaboration_invitation.controller'

export async function GET(
  req: NextRequest,
  ctx: { params: Promise<{ token: string }> },
) {
  return handle_collaboration_invitation_get(req, await ctx.params)
}

export async function POST(
  req: NextRequest,
  ctx: { params: Promise<{ token: string }> },
) {
  return handle_collaboration_invitation_accept(req, await ctx.params)
}

export async function DELETE(
  req: NextRequest,
  ctx: { params: Promise<{ token: string }> },
) {
  return handle_collaboration_invitation_decline(req, await ctx.params)
}
