import { NextRequest }               from 'next/server'
import { handle_invite_leaderboard } from '@/controller/v3/invites/v3.invite_public.controller'

export async function GET(req: NextRequest) {
  return handle_invite_leaderboard(req)
}
