import { NextRequest }    from 'next/server'
import { handle_step }    from '@/controller/v3/rewards/v3.rewards_public.controller'

export async function GET(
  req    : NextRequest,
  context: { params: Promise<{ slug: string; idx: string }> },
) {
  return handle_step(req, await context.params)
}
