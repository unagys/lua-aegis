import { NextRequest } from 'next/server'
import { handle_luraph_nodes } from '@/controller/v3/sync/v3.loader.controller'

export async function GET(req: NextRequest) {
  return handle_luraph_nodes(req)
}
