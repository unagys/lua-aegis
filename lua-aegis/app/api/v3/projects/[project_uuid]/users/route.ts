import { NextRequest }                           from 'next/server'
import { handle_users_post,
         handle_users_patch,
         handle_users_delete,
         handle_users_get_list }                 from '@/controller/v3/projects/v3.users_unified.controller'

export async function POST(
  req: NextRequest,
  ctx: { params: Promise<{ project_uuid: string }> },
) {
  return handle_users_post(req, await ctx.params)
}

export async function PATCH(
  req: NextRequest,
  ctx: { params: Promise<{ project_uuid: string }> },
) {
  return handle_users_patch(req, await ctx.params)
}

export async function DELETE(
  req: NextRequest,
  ctx: { params: Promise<{ project_uuid: string }> },
) {
  return handle_users_delete(req, await ctx.params)
}

export async function GET(
  req: NextRequest,
  ctx: { params: Promise<{ project_uuid: string }> },
) {
  return handle_users_get_list(req, await ctx.params)
}
