import { NextRequest }                                from 'next/server'
import { handle_user_delete,
         handle_user_update }                         from '@/controller/v3/projects/v3.user_actions.controller'
import { handle_user_get_by_identifier }              from '@/controller/v3/projects/v3.user_lookup.controller'

// - admin DELETE / PATCH (cookie auth) live here historically. the redesigned bot-facing GET also   - \\
// -  routes through this segment because Next.js doesn't allow sibling dynamic segments and the spec  - \\
// -  wants `/users/{discord_id|script_key|user_id}/` to be the canonical lookup path. the controller  - \\
// -  uses Bearer auth + resolve_user_identifier so any of the three identifier shapes resolves.        - \\
// - params.user_id stays named for backward compat; controllers treat the value as raw_identifier.    - \\

export async function GET(
  req: NextRequest,
  ctx: { params: Promise<{ project_uuid: string; user_id: string }> },
) {
  const { project_uuid, user_id } = await ctx.params
  return handle_user_get_by_identifier(req, { project_uuid, raw_identifier: user_id })
}

export async function DELETE(
  req: NextRequest,
  ctx: { params: Promise<{ project_uuid: string; user_id: string }> },
) {
  return handle_user_delete(req, await ctx.params)
}

export async function PATCH(
  req: NextRequest,
  ctx: { params: Promise<{ project_uuid: string; user_id: string }> },
) {
  return handle_user_update(req, await ctx.params)
}
