import { NextRequest }                   from 'next/server'
import { handle_auth_by_discord }        from '@/controller/v3/auth/v3.auth_by_discord.controller'

export async function GET(req: NextRequest) {
  return handle_auth_by_discord(req)
}

