import { NextRequest }        from 'next/server'
import { handle_v9_proxy }    from '@/controller/v9/v9.proxy.controller'

export async function POST(req: NextRequest) {
  return handle_v9_proxy(req)
}
