import { NextRequest }               from 'next/server'
import { handle_invite_oauth_start } from '@/controller/v3/invites/v3.invite_oauth.controller'

export async function GET(req: NextRequest) {
  return handle_invite_oauth_start(req)
}
