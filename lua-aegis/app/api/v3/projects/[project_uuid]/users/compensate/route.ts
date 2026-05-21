import { NextRequest }              from 'next/server'
import { handle_users_compensate } from '@/controller/v3/projects/v3.users_manage.controller'

export async function POST(
  req: NextRequest,
  ctx: { params: Promise<{ project_uuid: string }> },
) {
  return handle_users_compensate(req, await ctx.params)
}
