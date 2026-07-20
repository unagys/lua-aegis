import { NextRequest }                            from 'next/server'
import { handle_workspace_invitation_create,
         handle_workspace_invitations }           from '@/controller/v3/workspaces/v3.workspace_invitations.controller'

export async function GET(req: NextRequest) {
  return handle_workspace_invitations(req)
}

export async function POST(req: NextRequest) {
  return handle_workspace_invitation_create(req)
}
