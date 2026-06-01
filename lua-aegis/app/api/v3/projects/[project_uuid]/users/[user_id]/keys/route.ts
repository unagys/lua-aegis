import { NextRequest }              from 'next/server'
import { handle_user_keys_list }    from '@/controller/v3/projects/v3.user_lookup.controller'

// - segment [user_id] accepts any of UUID / discord_id / script_key. a discord_id returns ALL keys  - \\
// -  the user holds (panel key-selector); other shapes resolve to a single row. dual-auth via         - \\
// -  accept_either_auth (Bearer api_key OR session cookie).                                            - \\

export async function GET(
  req: NextRequest,
  ctx: { params: Promise<{ project_uuid: string; user_id: string }> },
) {
  const { project_uuid, user_id } = await ctx.params
  return handle_user_keys_list(req, { project_uuid, raw_identifier: user_id })
}
