import { NextRequest }                          from 'next/server'
import { handle_admin_invite_code_batch }       from '@/controller/v4/admin/v4.admin_invite_code_batch.controller'

export async function POST(req: NextRequest) {
  return handle_admin_invite_code_batch(req)
}
