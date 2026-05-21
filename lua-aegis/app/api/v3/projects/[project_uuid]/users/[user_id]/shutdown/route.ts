import { NextRequest }                  from 'next/server'
import { handle_user_shutdown }         from '@/controller/v3/projects/v3.user_lookup.controller'

// - the route segment is named `[user_id]` for backward compatibility with the existing admin       - \\
// -  cookie-auth routes at the same level. the bot accepts any of discord_id / script_key / user_id  - \\
// -  here; the controller resolves via resolve_user_identifier. params.user_id is renamed internally  - \\
// -  to raw_identifier.                                                                               - \\

export async function POST(
  req: NextRequest,
  ctx: { params: Promise<{ project_uuid: string; user_id: string }> },
) {
  const { project_uuid, user_id } = await ctx.params
  return handle_user_shutdown(req, { project_uuid, raw_identifier: user_id })
}
