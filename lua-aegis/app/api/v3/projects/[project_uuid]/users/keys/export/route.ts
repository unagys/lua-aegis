import { NextRequest }              from 'next/server'
import { handle_keys_export }      from '@/controller/v3/projects/v3.users_manage.controller'

export async function GET(
  req: NextRequest,
  ctx: { params: Promise<{ project_uuid: string }> },
) {
  return handle_keys_export(req, await ctx.params)
}
