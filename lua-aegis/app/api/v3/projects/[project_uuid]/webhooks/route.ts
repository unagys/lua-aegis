import { NextRequest }                                       from 'next/server'
import { handle_webhooks_get, handle_webhooks_patch }         from '@/controller/v3/projects/v3.project_webhooks.controller'

export async function GET(
  req: NextRequest,
  ctx: { params: Promise<{ project_uuid: string }> },
) {
  return handle_webhooks_get(req, await ctx.params)
}

export async function PATCH(
  req: NextRequest,
  ctx: { params: Promise<{ project_uuid: string }> },
) {
  return handle_webhooks_patch(req, await ctx.params)
}
