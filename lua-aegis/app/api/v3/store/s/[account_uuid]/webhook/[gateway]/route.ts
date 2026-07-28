import { NextRequest }          from 'next/server'
import { handle_store_webhook } from '@/controller/v3/store/v3.store_webhook.controller'

export async function POST(
  req    : NextRequest,
  context: { params: Promise<{ account_uuid: string; gateway: string }> },
) {
  return handle_store_webhook(req, await context.params)
}
