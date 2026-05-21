import { NextRequest }            from 'next/server'
import { handle_system_sync }     from '@/controller/v3/system/v3.system_sync.controller'

export async function GET(req: NextRequest) {
  return handle_system_sync(req)
}
