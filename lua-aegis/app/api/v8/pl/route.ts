import { NextRequest }        from 'next/server'
import { handle_preload }    from '@/controller/v8/v8.preload.controller'

export async function GET(req: NextRequest) {
  return handle_preload(req)
}
