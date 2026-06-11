import { NextRequest }   from 'next/server'
import { handle_v9_rs }  from '@/controller/v9/v9.rs.controller'

export async function GET(req: NextRequest) {
  return handle_v9_rs(req)
}
