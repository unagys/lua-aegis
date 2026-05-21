import { NextRequest }                  from 'next/server'
import { handle_callback_opaque }        from '@/controller/v3/rewards/v3.rewards_public.controller'

export async function GET(
  req    : NextRequest,
  context: { params: Promise<{ start_token: string; finish_token: string }> },
) {
  return handle_callback_opaque(req, await context.params)
}
