import { NextRequest }               from 'next/server'
import { handle_auth_me }            from '@/controller/v3/auth/v3.auth_me.controller'

export async function GET(req: NextRequest) {
  return handle_auth_me(req)
}

