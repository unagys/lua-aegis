import { NextRequest }                  from 'next/server'
import { handle_system_announcement }   from '@/controller/v3/system/v3.system_announcement.controller'

export async function GET(req: NextRequest) {
  return handle_system_announcement(req)
}
