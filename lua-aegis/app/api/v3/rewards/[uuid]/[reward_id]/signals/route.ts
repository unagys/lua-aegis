import { NextRequest }            from 'next/server'
import { handle_reward_signals }  from '@/controller/v3/rewards/v3.rewards_crud.controller'

export async function GET(
  req    : NextRequest,
  context: { params: Promise<{ uuid: string; reward_id: string }> },
) {
  return handle_reward_signals(req, await context.params)
}
