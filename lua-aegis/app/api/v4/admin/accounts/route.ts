import { NextRequest }                      from 'next/server'
import { handle_admin_accounts_list }       from '@/controller/v4/admin/v4.admin_accounts_list.controller'

export async function GET(req: NextRequest) {
  return handle_admin_accounts_list(req)
}
