import { NextRequest }                from 'next/server'
import { handle_store_oauth_callback } from '@/controller/v3/store/v3.store_oauth.controller'

export async function GET(req: NextRequest) {
  return handle_store_oauth_callback(req)
}
