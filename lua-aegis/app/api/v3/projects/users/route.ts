import { NextRequest }                from 'next/server'
import { handle_projects_users }      from '@/controller/v3/projects/v3.projects_users.controller'

export async function GET(req: NextRequest) {
  return handle_projects_users(req)
}

