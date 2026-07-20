import { NextRequest }                from 'next/server'
import { handle_workspace_active }    from '@/controller/v3/workspaces/v3.workspaces.controller'

export async function POST(req: NextRequest) {
  return handle_workspace_active(req)
}
