import { NextRequest }               from 'next/server'
import { handle_store_availability } from '@/controller/v3/store/v3.store_checkout.controller'

export async function GET(
  req    : NextRequest,
  context: { params: Promise<{ account_uuid: string }> },
) {
  return handle_store_availability(req, await context.params)
}
