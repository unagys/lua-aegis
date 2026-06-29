import { NextRequest }                       from 'next/server'
import { handle_auth_resend_verification }   from '@/controller/v3/auth/v3.auth_resend_verification.controller'

export async function POST(req: NextRequest) {
  return handle_auth_resend_verification(req)
}
