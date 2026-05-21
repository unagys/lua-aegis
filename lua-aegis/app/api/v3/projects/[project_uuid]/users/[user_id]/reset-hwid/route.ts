import { NextRequest }                  from 'next/server'
import { handle_user_reset_hwid_v3 }    from '@/controller/v3/projects/v3.user_lookup.controller'

// - segment is named [user_id] for path parity with sibling routes; controller treats it as a       - \\
// -  raw_identifier and resolves to the underlying user via resolve_user_identifier (UUID /          - \\
// -  discord_id / script_key all accepted). dual-auth via accept_either_auth.                         - \\

export async function POST(
  req: NextRequest,
  ctx: { params: Promise<{ project_uuid: string; user_id: string }> },
) {
  const { project_uuid, user_id } = await ctx.params
  return handle_user_reset_hwid_v3(req, { project_uuid, raw_identifier: user_id })
}
