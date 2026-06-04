import { NextRequest } from 'next/server'
import { handle_tlog } from '@/controller/v9/v9.tlog.controller'

export async function POST(req: NextRequest) {
  return handle_tlog(req)
}
