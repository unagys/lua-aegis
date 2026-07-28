import { NextRequest }             from 'next/server'
import { handle_store_oauth_start } from '@/controller/v3/store/v3.store_oauth.controller'

export async function GET(
  req    : NextRequest,
  context: { params: Promise<{ account_uuid: string }> },
) {
  return handle_store_oauth_start(req, await context.params)
}
