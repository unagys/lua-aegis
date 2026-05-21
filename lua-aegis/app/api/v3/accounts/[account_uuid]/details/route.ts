import { NextRequest }                   from 'next/server'
import { handle_accounts_details }       from '@/controller/v3/accounts/v3.accounts_details.controller'

export async function GET(
  req : NextRequest,
  ctx : { params: Promise<{ account_uuid: string }> },
) {
  return handle_accounts_details(req, await ctx.params)
}

