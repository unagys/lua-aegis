import { NextRequest }   from 'next/server'
import { handle_v9_dbg } from '@/controller/v9/v9.dbg.controller'

export async function POST(req: NextRequest) {
  return handle_v9_dbg(req)
}
