import { NextRequest }           from 'next/server'
import { handle_system_stats }   from '@/controller/v3/system/v3.system_stats.controller'

export async function GET(req: NextRequest) {

  return handle_system_stats(req)

}
