import { NextRequest }              from 'next/server'
import { handle_terms_of_service }   from '@/controller/v3/rewards/v3.rewards_public.controller'

export async function GET(req: NextRequest) {
  return handle_terms_of_service(req)
}
