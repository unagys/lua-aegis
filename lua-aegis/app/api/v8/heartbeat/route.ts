import { NextRequest }                         from 'next/server'
import { handle_heartbeat,
         handle_heartbeat_get }                 from '@/controller/v8/v8.heartbeat.controller'

export async function POST(req: NextRequest) {
  return handle_heartbeat(req)
}

export async function GET(req: NextRequest) {
  return handle_heartbeat_get(req)
}
