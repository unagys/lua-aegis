import { NextRequest, NextResponse } from 'next/server'
import { handle_v9_auth_init }    from '@/controller/v9/v9.auth_init.controller'
import { handle_a7mc_init }       from '@/controller/v9/v9.a7mc.controller'
import { a7mc_request_allowed }   from '@core/auth/a7mc_config'

export async function GET(req: NextRequest) {
  return handle_v9_auth_init(req)
}

export async function POST(req: NextRequest) {
  if (!a7mc_request_allowed(req)) return new NextResponse(null, { status: 405, headers: { Allow: 'GET' } })
  return handle_a7mc_init(req)
}
