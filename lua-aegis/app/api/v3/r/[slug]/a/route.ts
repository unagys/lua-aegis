import { NextRequest }    from 'next/server'
import { handle_attest }  from '@/controller/v3/rewards/v3.rewards_public.controller'

export async function POST(
  req    : NextRequest,
  context: { params: Promise<{ slug: string }> },
) {
  return handle_attest(req, await context.params)
}
