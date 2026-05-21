import { NextRequest }                             from 'next/server'
import { handle_admin_invite_code_generate }      from '@/controller/v4/admin/v4.admin_invite_code_generate.controller'

export async function POST(req: NextRequest) {
  return handle_admin_invite_code_generate(req)
}
