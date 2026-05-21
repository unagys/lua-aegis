import { NextRequest }         from 'next/server'
import { handle_bootstrap }    from '@/controller/v3/rewards/v3.rewards_public.controller'

export async function GET(
  req    : NextRequest,
  context: { params: Promise<{ slug: string }> },
) {
  return handle_bootstrap(req, await context.params)
}
