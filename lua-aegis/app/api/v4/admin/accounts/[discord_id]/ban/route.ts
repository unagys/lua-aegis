import { NextRequest }                  from 'next/server'
import { handle_admin_account_ban }     from '@/controller/v4/admin/v4.admin_account_ban.controller'

export async function POST(
  req : NextRequest,
  ctx : { params: Promise<{ discord_id: string }> },
) {
  return handle_admin_account_ban(req, await ctx.params)
}
