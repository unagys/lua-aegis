import { NextRequest }                          from 'next/server'
import { handle_user_session_shutdown }        from '@/controller/v3/projects/v3.user_actions.controller'

export async function POST(
  req: NextRequest,
  ctx: { params: Promise<{ project_uuid: string; user_id: string; session_id: string }> },
) {
  return handle_user_session_shutdown(req, await ctx.params)
}
