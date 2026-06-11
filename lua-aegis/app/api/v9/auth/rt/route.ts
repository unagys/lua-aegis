import { NextRequest }   from 'next/server'
import { handle_v9_rt }  from '@/controller/v9/v9.rt.controller'

export async function GET(req: NextRequest) {
  return handle_v9_rt(req)
}
