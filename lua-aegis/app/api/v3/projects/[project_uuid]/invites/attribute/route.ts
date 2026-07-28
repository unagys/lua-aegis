import { NextRequest }             from 'next/server'
import { handle_invite_attribute } from '@/controller/v3/invites/v3.invite_attribute.controller'

export async function POST(
  req: NextRequest,
  ctx: { params: Promise<{ project_uuid: string }> },
) {
  return handle_invite_attribute(req, await ctx.params)
}
