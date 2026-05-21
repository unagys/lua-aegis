import { NextRequest }                  from 'next/server'
import { handle_user_message }          from '@/controller/v3/projects/v3.user_lookup.controller'

// - same naming convention as ../shutdown/route.ts: segment is [user_id] but accepts any of         - \\
// -  discord_id / script_key / user_id. controller resolves via resolve_user_identifier.              - \\

export async function POST(
  req: NextRequest,
  ctx: { params: Promise<{ project_uuid: string; user_id: string }> },
) {
  const { project_uuid, user_id } = await ctx.params
  return handle_user_message(req, { project_uuid, raw_identifier: user_id })
}
