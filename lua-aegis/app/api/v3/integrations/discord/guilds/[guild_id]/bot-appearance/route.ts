import { NextRequest }                       from 'next/server'
import { handle_bot_appearance }             from '@/controller/v3/integrations/v3.discord_bot_appearance.controller'

export async function POST(req: NextRequest, { params }: { params: Promise<{ guild_id: string }> }) {
  const { guild_id } = await params
  return handle_bot_appearance(req, guild_id)
}
