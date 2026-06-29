import { NextRequest }                    from 'next/server'
import { handle_auth_forgot_password }    from '@/controller/v3/auth/v3.auth_forgot_password.controller'

export async function POST(req: NextRequest) {
  return handle_auth_forgot_password(req)
}
