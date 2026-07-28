import { NextRequest }               from 'next/server'
import { handle_invite_config_get,
         handle_invite_config_put }  from '@/controller/v3/invites/v3.invite_config.controller'

export async function GET(
  req: NextRequest,
  ctx: { params: Promise<{ project_uuid: string }> },
) {
  return handle_invite_config_get(req, await ctx.params)
}

export async function PUT(
  req: NextRequest,
  ctx: { params: Promise<{ project_uuid: string }> },
) {
  return handle_invite_config_put(req, await ctx.params)
}
