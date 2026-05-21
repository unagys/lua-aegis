import { NextRequest }                from 'next/server'
import { handle_checkpoint_create }   from '@/controller/v3/rewards/v3.rewards_crud.controller'

export async function POST(
  req    : NextRequest,
  context: { params: Promise<{ uuid: string; reward_id: string }> },
) {
  return handle_checkpoint_create(req, await context.params)
}
