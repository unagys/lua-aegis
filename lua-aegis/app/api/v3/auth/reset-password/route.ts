import { NextRequest }                   from 'next/server'
import { handle_auth_reset_password }    from '@/controller/v3/auth/v3.auth_reset_password.controller'

export async function POST(req: NextRequest) {
  return handle_auth_reset_password(req)
}
