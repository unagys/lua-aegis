import { NextRequest }                  from 'next/server'
import { handle_script_broadcast }      from '@/controller/v3/projects/v3.script_manage.controller'

interface route_params {
  params: Promise<{ project_uuid: string; script_uuid: string }>
}

export async function POST(req: NextRequest, ctx: route_params) {
  const p = await ctx.params
  return handle_script_broadcast(req, p)
}
