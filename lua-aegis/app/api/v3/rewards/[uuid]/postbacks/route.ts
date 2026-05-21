import { NextRequest }                from 'next/server'
import { handle_postbacks_recent }     from '@/controller/v3/rewards/v3.rewards_crud.controller'

export async function GET(
  req    : NextRequest,
  context: { params: Promise<{ uuid: string }> },
) {
  return handle_postbacks_recent(req, await context.params)
}
