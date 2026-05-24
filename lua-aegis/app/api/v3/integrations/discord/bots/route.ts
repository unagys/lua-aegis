import { NextRequest }                from 'next/server'
import { handle_discord_bots }       from '@/controller/v3/integrations/v3.discord_bots.controller'

export async function GET(req: NextRequest) {
  return handle_discord_bots(req)
}
