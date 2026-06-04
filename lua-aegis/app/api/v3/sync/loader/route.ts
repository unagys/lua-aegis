import { NextRequest } from 'next/server'
import { handle_loader_get, handle_loader_action } from '@/controller/v3/sync/v3.loader.controller'

export async function GET(req: NextRequest) {
  return handle_loader_get(req)
}

export async function POST(req: NextRequest) {
  return handle_loader_action(req)
}
