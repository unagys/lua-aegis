import { NextRequest }                                from 'next/server'
import { handle_users_get_sessions_alias }            from '@/controller/v3/projects/v3.user_lookup.controller'

export async function GET(
  req: NextRequest,
  ctx: { params: Promise<{ project_uuid: string }> },
) {
  return handle_users_get_sessions_alias(req, await ctx.params)
}
