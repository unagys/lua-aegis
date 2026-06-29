import { NextRequest }                  from 'next/server'
import { handle_me_set_credentials }    from '@/controller/v3/me/v3.me_credentials.controller'

export async function POST(req: NextRequest) {
  return handle_me_set_credentials(req)
}
