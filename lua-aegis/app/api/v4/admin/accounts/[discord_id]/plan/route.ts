import { NextRequest }                      from 'next/server'
import { handle_admin_account_setplan }     from '@/controller/v4/admin/v4.admin_account_setplan.controller'

export async function POST(
  req : NextRequest,
  ctx : { params: Promise<{ discord_id: string }> },
) {
  return handle_admin_account_setplan(req, await ctx.params)
}
