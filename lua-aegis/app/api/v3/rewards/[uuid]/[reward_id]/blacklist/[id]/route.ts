import { NextRequest }                from 'next/server'
import { handle_blacklist_delete }    from '@/controller/v3/rewards/v3.rewards_crud.controller'

export async function DELETE(
  req    : NextRequest,
  context: { params: Promise<{ uuid: string; reward_id: string; id: string }> },
) {
  return handle_blacklist_delete(req, await context.params)
}
