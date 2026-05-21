import { NextRequest }            from 'next/server'
import { handle_privacy_policy }   from '@/controller/v3/rewards/v3.rewards_public.controller'

export async function GET(req: NextRequest) {
  return handle_privacy_policy(req)
}
