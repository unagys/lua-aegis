import { NextRequest }            from 'next/server'
import { handle_store_claim }      from '@/controller/v3/store/v3.store_checkout.controller'

export async function GET(
  req    : NextRequest,
  context: { params: Promise<{ claim_token: string }> },
) {
  return handle_store_claim(req, await context.params)
}
