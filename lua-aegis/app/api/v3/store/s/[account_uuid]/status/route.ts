import { NextRequest }         from 'next/server'
import { handle_store_status } from '@/controller/v3/store/v3.store_checkout.controller'

export async function POST(
  req    : NextRequest,
  context: { params: Promise<{ account_uuid: string }> },
) {
  return handle_store_status(req, await context.params)
}
