import { NextRequest }            from 'next/server'
import { handle_system_redis }    from '@/controller/v3/system/v3.system_redis.controller'

export async function GET(req: NextRequest) {

  return handle_system_redis(req)

}
