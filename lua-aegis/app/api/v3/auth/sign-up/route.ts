import { NextRequest }                   from 'next/server'
import { handle_auth_sign_up }           from '@/controller/v3/auth/v3.auth_sign_up.controller'

export async function POST(req: NextRequest) {
  return handle_auth_sign_up(req)
}

