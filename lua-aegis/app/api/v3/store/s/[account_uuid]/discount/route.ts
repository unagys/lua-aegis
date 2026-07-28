import { NextRequest }                 from 'next/server'
import { handle_store_discount_check } from '@/controller/v3/store/v3.store_checkout.controller'

export async function POST(
  req    : NextRequest,
  context: { params: Promise<{ account_uuid: string }> },
) {
  return handle_store_discount_check(req, await context.params)
}
