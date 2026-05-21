import { NextRequest }                   from 'next/server'
import { handle_projects,
         handle_create_project }         from '@/controller/v3/projects/v3.projects.controller'

export async function GET(req: NextRequest) {
  return handle_projects(req)
}

export async function POST(req: NextRequest) {
  return handle_create_project(req)
}
