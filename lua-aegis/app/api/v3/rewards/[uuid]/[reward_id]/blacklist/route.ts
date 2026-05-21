import { NextRequest } from 'next/server'
import { handle_blacklist_list,
         handle_blacklist_create } from '@/controller/v3/rewards/v3.rewards_crud.controller'

export async function GET(
  req    : NextRequest,
  context: { params: Promise<{ uuid: string; reward_id: string }> },
) {
  return handle_blacklist_list(req, await context.params)
}

export async function POST(
  req    : NextRequest,
  context: { params: Promise<{ uuid: string; reward_id: string }> },
) {
  return handle_blacklist_create(req, await context.params)
}
