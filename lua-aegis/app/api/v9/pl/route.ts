import { NextRequest }            from 'next/server'
import { handle_v9_preload }      from '@/controller/v9/v9.preload.controller'

export async function GET(req: NextRequest) {
  return handle_v9_preload(req)
}
