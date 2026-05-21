import { NextRequest }                  from 'next/server'
import { handle_accounts_redeem }      from '@/controller/v3/accounts/v3.accounts_redeem.controller'

export async function POST(
  req : NextRequest,
  ctx : { params: Promise<{ account_uuid: string }> },
) {
  return handle_accounts_redeem(req, await ctx.params)
}
