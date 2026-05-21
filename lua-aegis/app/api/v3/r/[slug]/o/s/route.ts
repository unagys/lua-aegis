import { NextRequest }         from 'next/server'
import { handle_oauth_start }   from '@/controller/v3/rewards/v3.rewards_oauth.controller'

export async function GET(
  req    : NextRequest,
  context: { params: Promise<{ slug: string }> },
) {
  return handle_oauth_start(req, await context.params)
}
