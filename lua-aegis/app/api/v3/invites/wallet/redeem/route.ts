import { NextRequest }          from 'next/server'
import { handle_invite_redeem } from '@/controller/v3/invites/v3.invite_public.controller'

export async function POST(req: NextRequest) {
  return handle_invite_redeem(req)
}
