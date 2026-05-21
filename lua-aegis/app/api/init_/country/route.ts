import { NextRequest }        from 'next/server'
import { handle_system_flag } from '@/controller/v3/system/v3.system_flag.controller'

export async function GET(req: NextRequest) {
  return handle_system_flag(req)
}
