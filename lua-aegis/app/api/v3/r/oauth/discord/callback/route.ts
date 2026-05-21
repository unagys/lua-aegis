import { NextRequest }              from 'next/server'
import { handle_oauth_callback }     from '@/controller/v3/rewards/v3.rewards_oauth.controller'

export async function GET(req: NextRequest) {
  return handle_oauth_callback(req)
}
