import { NextRequest } from 'next/server'
import { handle_reward_get,
         handle_reward_update,
         handle_reward_delete } from '@/controller/v3/rewards/v3.rewards_crud.controller'

export async function GET(
  req    : NextRequest,
  context: { params: Promise<{ uuid: string; reward_id: string }> },
) {
  return handle_reward_get(req, await context.params)
}

export async function PUT(
  req    : NextRequest,
  context: { params: Promise<{ uuid: string; reward_id: string }> },
) {
  return handle_reward_update(req, await context.params)
}

export async function DELETE(
  req    : NextRequest,
  context: { params: Promise<{ uuid: string; reward_id: string }> },
) {
  return handle_reward_delete(req, await context.params)
}
