import { NextRequest }                        from 'next/server'
import { handle_accounts_invite_history }    from '@/controller/v3/accounts/v3.accounts_invite_history.controller'

export async function GET(
  req     : NextRequest,
  context : { params: Promise<{ account_uuid: string }> },
) {
  return handle_accounts_invite_history(req, await context.params)
}
