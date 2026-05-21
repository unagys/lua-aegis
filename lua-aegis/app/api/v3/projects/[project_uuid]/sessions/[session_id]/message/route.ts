import { NextRequest }                    from 'next/server'
import { handle_bot_session_message }    from '@/controller/v3/projects/v3.bot_sessions.controller'

export async function POST(
  req: NextRequest,
  ctx: { params: Promise<{ project_uuid: string; session_id: string }> },
) {
  return handle_bot_session_message(req, await ctx.params)
}
