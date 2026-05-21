import { NextRequest }            from 'next/server'
import { handle_postback }         from '@/controller/v3/rewards/v3.rewards_public.controller'

export async function GET(
  req    : NextRequest,
  context: { params: Promise<{ postback_token: string }> },
) {
  return handle_postback(req, await context.params)
}
