import { NextRequest }                  from 'next/server'
import { handle_admin_account_get }     from '@/controller/v4/admin/v4.admin_account_get.controller'

export async function GET(
  req : NextRequest,
  ctx : { params: Promise<{ discord_id: string }> },
) {
  return handle_admin_account_get(req, await ctx.params)
}
