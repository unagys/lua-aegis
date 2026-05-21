import { NextRequest }                  from 'next/server'
import { handle_user_sessions_v3 }      from '@/controller/v3/projects/v3.user_lookup.controller'

// - segment [user_id] accepts any of UUID / discord_id / script_key — controller resolves via      - \\
// -  resolve_user_identifier. dual-auth (Bearer api_key OR session cookie) via accept_either_auth.   - \\

export async function GET(
  req: NextRequest,
  ctx: { params: Promise<{ project_uuid: string; user_id: string }> },
) {
  const { project_uuid, user_id } = await ctx.params
  return handle_user_sessions_v3(req, { project_uuid, raw_identifier: user_id })
}
