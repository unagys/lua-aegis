import { NextRequest } from 'next/server'
import { handle_checkpoint_update,
         handle_checkpoint_delete } from '@/controller/v3/rewards/v3.rewards_crud.controller'

export async function PUT(
  req    : NextRequest,
  context: { params: Promise<{ uuid: string; reward_id: string; cp_id: string }> },
) {
  return handle_checkpoint_update(req, await context.params)
}

export async function DELETE(
  req    : NextRequest,
  context: { params: Promise<{ uuid: string; reward_id: string; cp_id: string }> },
) {
  return handle_checkpoint_delete(req, await context.params)
}
