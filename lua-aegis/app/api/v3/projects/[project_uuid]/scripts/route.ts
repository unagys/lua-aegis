import { NextRequest }                        from 'next/server'
import { handle_projects_scripts }           from '@/controller/v3/projects/v3.projects_scripts.controller'
import { handle_create_script }              from '@/controller/v3/projects/v3.projects_scripts_create.controller'

export async function GET(
  req: NextRequest,
  ctx: { params: Promise<{ project_uuid: string }> },
) {
  return handle_projects_scripts(req, await ctx.params)
}

export async function POST(
  req: NextRequest,
  ctx: { params: Promise<{ project_uuid: string }> },
) {
  return handle_create_script(req, await ctx.params)
}

