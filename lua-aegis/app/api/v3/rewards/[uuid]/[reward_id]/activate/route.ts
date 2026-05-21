import { NextRequest }              from 'next/server'
import { handle_reward_activate }   from '@/controller/v3/rewards/v3.rewards_crud.controller'

export async function POST(
  req    : NextRequest,
  context: { params: Promise<{ uuid: string; reward_id: string }> },
) {
  return handle_reward_activate(req, await context.params)
}
