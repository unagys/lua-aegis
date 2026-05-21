import { NextRequest }              from 'next/server'
import { handle_rewards }           from '@/controller/v3/rewards/v3.rewards.controller'
import { handle_reward_create }    from '@/controller/v3/rewards/v3.rewards_crud.controller'

export async function GET(
  req     : NextRequest,
  context : { params: Promise<{ uuid: string }> },
) {
  return handle_rewards(req, await context.params)
}

export async function POST(
  req     : NextRequest,
  context : { params: Promise<{ uuid: string }> },
) {
  return handle_reward_create(req, await context.params)
}
