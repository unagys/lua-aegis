import { NextRequest }             from 'next/server'
import { handle_v9_heartbeat }     from '@/controller/v9/v9.heartbeat.controller'

export async function GET(req: NextRequest) {
  return handle_v9_heartbeat(req)
}
