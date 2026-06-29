import { NextRequest }                     from 'next/server'
import { handle_auth_by_discord_complete } from '@/controller/v3/auth/v3.auth_by_discord_complete.controller'

export async function POST(req: NextRequest) {
  return handle_auth_by_discord_complete(req)
}
