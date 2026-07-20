import { NextRequest }              from 'next/server'
import { handle_workspaces }        from '@/controller/v3/workspaces/v3.workspaces.controller'

export async function GET(req: NextRequest) {
  return handle_workspaces(req)
}
