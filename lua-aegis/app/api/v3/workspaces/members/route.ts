import { NextRequest }                 from 'next/server'
import { handle_workspace_members }    from '@/controller/v3/workspaces/v3.workspace_members.controller'

export async function GET(req: NextRequest) {
  return handle_workspace_members(req)
}
