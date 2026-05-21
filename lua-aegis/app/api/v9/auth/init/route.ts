import { NextRequest }            from 'next/server'
import { handle_v9_auth_init }    from '@/controller/v9/v9.auth_init.controller'

export async function GET(req: NextRequest) {
  return handle_v9_auth_init(req)
}
