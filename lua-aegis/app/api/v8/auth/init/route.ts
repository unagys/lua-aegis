import { NextRequest }               from 'next/server'
import { handle_auth_init }          from '@/controller/v8/v8.auth_init.controller'

export async function GET(req: NextRequest) {
  return handle_auth_init(req)
}
